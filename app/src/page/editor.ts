import { baseKeymap, chainCommands, exitCode, setBlockType, toggleMark } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import { Fragment, type MarkType, Slice } from 'prosemirror-model'
import { type Command, EditorState, Plugin, Selection, TextSelection, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { type Block, parse, serialize } from '../domain/markdown'
import { backspace } from './heldBackspace'
import { schema, toBlocks, toDoc } from './schema'

export interface EditorOptions {
  content: string
  lang: string
  onChange(markdown: string): void
  /** The editor wants the caret seen: the pager turns to its page. */
  onCaret(view: EditorView): void
  onFocusChange?(focused: boolean): void
  /** False while another window writes this piece. */
  editable?(): boolean
  /** The selection moved or changed: the selection menu follows it. */
  onSelection?(view: EditorView, tr: Transaction): void
  /** A key the page handles first (arrows at a page's edge); true when it did. */
  onKey?(view: EditorView, event: KeyboardEvent): boolean
  /** `# ` was typed at the start of a line, at this position. It is in the text by now, as typed. */
  onChapterLine?(at: number): void
  /** Undo with no step left in this section. True when the page did something with it. */
  onUndoPast?(): boolean
  /**
   * A new press of Backspace with the caret at the very start of the text and nothing selected, once it has taken back
   * no formatting rule. Never a key held down. True when the page did something with it.
   */
  onBackspaceAtStart?(): boolean
  /** The section's history from when its page last closed, on the text this page opens with. */
  resume?: EditorState
}

export interface Editor {
  view: EditorView
  /** Which formatting the selection carries, for the pressed state of B, I and the quote. */
  active(): { bold: boolean; italic: boolean; quote: boolean }
  markdown(): string
  focus(): void
  /** Formatting from the selection menu or the writing bar. */
  run(command: 'bold' | 'italic' | 'quote' | 'undo' | 'redo'): void
  /** While a chapter starts in it: the text is what is being split, so it takes no change. */
  hold(on: boolean): void
  /**
   * Types at the caret, as the writer would: each letter meets the rules typing meets, and a line end is Return. A
   * selection is not typed over: the letters go in where it starts.
   */
  type(text: string): void
  destroy(): void
}

export function createEditor(mount: HTMLElement, options: EditorOptions): Editor {
  let held = false
  const stepBack: Command = (state, dispatch, view) => undo(state, dispatch, view) || (options.onUndoPast?.() ?? false)
  const plugins = [
    inputRules({ rules: markdownRules() }),
    keymap({
      Backspace: undoInputRule,
      'Mod-z': stepBack,
      'Shift-Mod-z': redo,
      'Mod-b': toggleMark(schema.marks.strong),
      'Mod-i': toggleMark(schema.marks.em),
      'Shift-Enter': chainCommands(exitCode, insertBreak),
      // Return only ever makes a new paragraph, and a pull quote ends with it.
      Enter: chainCommands(leaveQuote, baseKeymap.Enter!),
    }),
    // After the rule above, before the keys that delete: a key still held since a join does nothing.
    backspaceAtStart(() => options.onBackspaceAtStart?.() ?? false),
    keymap(baseKeymap),
    history({ newGroupDelay: 1000 }),
    placeholder(),
    nightFocus(),
    new Plugin({
      filterTransaction(tr, state) {
        if (!tr.docChanged) return true
        if (held) return false
        // Words going while Backspace is still down from a join stay: the writer was not looking at them (heldBackspace.ts).
        if (tr.doc.content.size < state.doc.content.size) return backspace.deletes()
        backspace.typed()
        return true
      },
    }),
  ]
  // The history is the one plugin state that carries over: everything else belongs to this page.
  const state = options.resume?.reconfigure({ plugins }) ?? EditorState.create({ doc: toDoc(parse(options.content)), plugins })

  // The mount is the text itself, so the pager can lay it out in columns as one box.
  const view = new EditorView(
    { mount },
    {
      state,
      editable: () => options.editable?.() ?? true,
      attributes: { class: 'body', lang: options.lang, spellcheck: 'true', 'aria-label': 'Text', 'aria-multiline': 'true', role: 'textbox' },
      // Pasted plain text is read as Markdown, with the same rules as typing (0003).
      // Markdown outside the v1 marks, headings included, arrives as plain paragraphs.
      clipboardTextParser: (text) => new Slice(Fragment.from(toDoc(parse(text).map(plainIfRaw)).content), 0, 0),
      clipboardTextSerializer: asMarkdown,
      // The pager turns to the caret; nothing scrolls by itself.
      handleKeyDown: (v, e) => options.onKey?.(v, e) ?? false,
      handleScrollToSelection: (v) => {
        options.onCaret(v)
        return true
      },
      handleDOMEvents: {
        focus: () => void options.onFocusChange?.(true),
        blur: () => void options.onFocusChange?.(false),
        keyup: (_, e) => void (e.key === 'Backspace' && e.isTrusted && backspace.up()),
        ...tapsAreThePhones(),
      },
      dispatchTransaction(tr) {
        const next = view.state.apply(tr)
        view.updateState(next)
        if (tr.docChanged) options.onChange(serialize(toBlocks(next.doc)))
        if (tr.selectionSet || tr.docChanged || tr.storedMarksSet) options.onSelection?.(view, tr)
        const line = tr.getMeta(CHAPTER_LINE) as number | undefined
        if (line !== undefined) options.onChapterLine?.(line)
      },
    },
  )

  return {
    view,
    markdown: () => serialize(toBlocks(view.state.doc)),
    active: () => ({
      bold: markActive(view.state, schema.marks.strong),
      italic: markActive(view.state, schema.marks.em),
      quote: view.state.selection.$from.parent.type === schema.nodes.quote,
    }),
    focus: () => view.focus(),
    run(command) {
      const commands: Record<typeof command, Command> = {
        bold: toggleMark(schema.marks.strong),
        italic: toggleMark(schema.marks.em),
        quote: toggleQuote,
        undo: stepBack,
        redo,
      }
      commands[command](view.state, view.dispatch, view)
      view.focus()
    },
    hold(on) {
      held = on
    },
    type(text) {
      for (const letter of text) {
        const { from, empty } = view.state.selection
        if (!empty) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from)))
        if (letter === '\n') {
          const key = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' })
          view.someProp('handleKeyDown', (handle) => handle(view, key))
          continue
        }
        const insert = (): Transaction => view.state.tr.insertText(letter, from, from).scrollIntoView()
        if (!view.someProp('handleTextInput', (handle) => handle(view, from, from, letter, insert))) view.dispatch(insert())
      }
    },
    destroy: () => view.destroy(),
  }
}

/**
 * Backspace, plain, in the text. Held on since a join it does nothing; a new press at the very start of the text, with
 * nothing selected, is the page's to answer (DESIGN.md, Books and chapters). An Android keyboard sends no such key: the
 * editor stands one in when a Backspace there changed nothing, as at the start of the text, and it arrives here too.
 */
function backspaceAtStart(atStart: () => boolean): Plugin {
  return new Plugin({
    props: {
      handleKeyDown(view, e) {
        if (e.key !== 'Backspace' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return false
        const { fresh, swallow } = backspace.key({ repeat: e.repeat === true, isTrusted: e.isTrusted })
        if (swallow) return true
        const { selection, doc } = view.state
        if (!fresh || !selection.empty || selection.from !== Selection.atStart(doc).from) return false
        return atStart()
      },
    },
  })
}

/** How long the editor takes clicks in one place to belong together. */
const CLICKS_TOGETHER = 500

/**
 * The phone decides what a double or a triple tap selects. The editor counts clicks too, more slowly
 * than iOS does, so a tap and then a double tap was a triple click to it: it took the whole paragraph
 * in place of the word. A tap soon after another never reaches its count.
 */
export function tapsAreThePhones(): { touchstart(view: EditorView, e: Event): void; mousedown(view: EditorView, e: Event): boolean } {
  let touched = Number.NEGATIVE_INFINITY
  let tapped = Number.NEGATIVE_INFINITY
  return {
    touchstart(_, e) {
      touched = e.timeStamp
    },
    mousedown(_, e) {
      // A mouse, on a screen that takes both, keeps the editor's clicks.
      if (e.timeStamp - touched > 1000) return false
      const again = e.timeStamp - tapped < CLICKS_TOGETHER
      tapped = e.timeStamp
      return again
    },
  }
}

/** Text copied from the page is Markdown. */
export function asMarkdown(slice: Slice): string {
  return serialize(toBlocks(schema.nodes.doc.create(null, slice.content.size ? slice.content : undefined)))
}

/** Old text on the page (DESIGN.md, The Time Machine). */
export interface Reader {
  view: EditorView
  /** Shows this text in place of what it held. */
  show(markdown: string): void
  destroy(): void
}

/**
 * Text to read and not change, through the editor's own schema, so it looks exactly like the page. It
 * has none of the editor's plugins: no caret, no history, and night dims nothing here.
 */
export function createReader(mount: HTMLElement, content: string, lang: string, onSelection?: (view: EditorView) => void): Reader {
  const stateOf = (markdown: string): EditorState => EditorState.create({ doc: toDoc(parse(markdown)) })
  const view = new EditorView(
    { mount },
    {
      state: stateOf(content),
      editable: () => false,
      attributes: { class: 'body', lang, 'aria-label': 'Text' },
      clipboardTextSerializer: asMarkdown,
      // The words selected can be brought back or copied: the screen follows the selection.
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr))
        if (tr.selectionSet || tr.docChanged) onSelection?.(view)
      },
    },
  )
  return {
    view,
    show(markdown) {
      view.updateState(stateOf(markdown))
      onSelection?.(view)
    },
    destroy: () => view.destroy(),
  }
}

function markActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks())
  return state.doc.rangeHasMark(from, to, type)
}

/**
 * A line break inside a paragraph. Markdown cannot hold one at a paragraph's
 * start or two in a row (they would read back as a new paragraph), so those
 * are refused. One left at the end with nothing after it is only space.
 */
const insertBreak: Command = (state, dispatch) => {
  const { $from, $to } = state.selection
  if ($from.parent.type === schema.nodes.raw) return false
  const before = $from.nodeBefore
  const after = $to.nodeAfter
  if (!before || before.type === schema.nodes.hard_break || after?.type === schema.nodes.hard_break) return true
  dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView())
  return true
}

function plainIfRaw(block: Block): Block {
  return block.type === 'raw' ? { type: 'paragraph', spans: [{ text: block.text, marks: [] }] } : block
}

/** Only the selected words become the pull quote: their paragraph splits around them. */
export const toggleQuote: Command = (state, dispatch) => {
  const { $from, $to, empty } = state.selection
  const inQuote = $from.parent.type === schema.nodes.quote
  if (inQuote || empty) return setBlockType(inQuote ? schema.nodes.paragraph : schema.nodes.quote)(state, dispatch)
  if (!setBlockType(schema.nodes.quote)(state)) return false
  if (dispatch) {
    const tr = state.tr
    // The end first, so the start's position still holds. The space between the quote and the words
    // around it goes with the split.
    if ($to.parent.type === schema.nodes.paragraph) {
      const rest = $to.parent.textBetween($to.parentOffset, $to.parent.content.size, undefined, '￼')
      const space = rest.length - rest.trimStart().length
      tr.delete($to.pos, $to.pos + space)
      if (space < rest.length) tr.split($to.pos)
    }
    if ($from.parent.type === schema.nodes.paragraph) {
      const lead = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼')
      const space = lead.length - lead.trimEnd().length
      tr.delete($from.pos - space, $from.pos)
      if (space < lead.length) tr.split($from.pos - space)
    }
    const from = tr.mapping.map($from.pos, 1)
    const to = tr.mapping.map($to.pos, -1)
    tr.setBlockType(from, to, schema.nodes.quote)
    dispatch(tr.setSelection(TextSelection.create(tr.doc, from, to)).scrollIntoView())
  }
  return true
}

/** Return at the end of a pull quote starts a plain paragraph after it. */
const leaveQuote: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type !== schema.nodes.quote || $from.parentOffset !== $from.parent.content.size) return false
  if (dispatch) {
    const after = $from.after()
    const tr = state.tr.insert(after, schema.nodes.paragraph.create())
    dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView())
  }
  return true
}

function markdownRules(): InputRule[] {
  return [
    markRule(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, schema.marks.strong),
    markRule(/(?<![*\\])\*([^*\s](?:[^*]*[^*\s])?)\*$/, schema.marks.em),
    textblockTypeInputRule(/^>\s$/, schema.nodes.quote),
    chapterLineRule(),
  ]
}

const CHAPTER_LINE = 'chapterLine'

/**
 * `# ` at the start of a line, or after a line break in a paragraph: the space goes in as typed and
 * the page is told. Only a book makes anything of it, and pasting runs no rule (0003).
 */
function chapterLineRule(): InputRule {
  return new InputRule(
    /(?:^|\ufffc)#\s$/,
    (state, match, start, end) => {
      if (state.doc.resolve(start).parent.type !== schema.nodes.paragraph) return null
      const hash = start + match[0].length - 2
      return state.tr.insertText(match[0].slice(-1), state.selection.from, end).setMeta(CHAPTER_LINE, hash)
    },
    { undoable: false },
  )
}

/** `*word*` becomes italic as you type the closing star. */
function markRule(pattern: RegExp, type: MarkType): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    // Markdown kept as written stays as written.
    if (state.doc.resolve(start).parent.type === schema.nodes.raw) return null
    const inner = match[1]!
    const tr = state.tr.replaceWith(start, end, schema.text(inner, [...state.doc.resolve(start).marks(), type.create()]))
    return tr.removeStoredMark(type)
  })
}

/** "Untitled" belongs to the title; the empty body says "Begin anywhere." (DESIGN.md). */
function placeholder(): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const doc = state.doc
        const only = doc.firstChild
        if (doc.childCount !== 1 || !only || only.content.size > 0) return null
        return DecorationSet.create(doc, [Decoration.node(0, only.nodeSize, { class: 'empty', 'data-placeholder': 'Begin anywhere.' })])
      },
    },
  })
}

/** At night, paragraphs before the one being written dim (DESIGN.md, Behaviour). CSS decides when it shows. */
function nightFocus(): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const index = state.selection.$head.index(0)
        if (index === 0) return null
        const decorations: Decoration[] = []
        state.doc.forEach((node, offset, i) => {
          if (i < index) decorations.push(Decoration.node(offset, offset + node.nodeSize, { class: 'earlier' }))
        })
        return DecorationSet.create(state.doc, decorations)
      },
    },
  })
}

/**
 * Where a selection is on the page in view, for the selection menu: only the words shown count, as the rest
 * of a selection across pages stands a screen's width away. Null for a caret, while not writing, or when none
 * of the selection is on this page. Old text being read has no focus to need: `reading` asks for its selection.
 */
export function selectionBox(view: EditorView, viewport: HTMLElement | null, reading = false): DOMRect | null {
  const { from, to, empty } = view.state.selection
  if (empty || !viewport || !(reading || view.hasFocus())) return null
  const page = viewport.getBoundingClientRect()
  const start = view.domAtPos(from)
  const end = view.domAtPos(to)
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const shown = [...range.getClientRects()].filter((b) => b.height > 0 && b.right > page.left + 1 && b.left < page.right - 1)
  if (!shown.length) return null
  // A paragraph's own box can run on past the page, so the page bounds them.
  const left = Math.max(page.left, Math.min(...shown.map((b) => b.left)))
  const right = Math.min(page.right, Math.max(...shown.map((b) => b.right)))
  const top = Math.max(page.top, Math.min(...shown.map((b) => b.top)))
  const bottom = Math.min(page.bottom, Math.max(...shown.map((b) => b.bottom)))
  return new DOMRect(left, top, right - left, bottom - top)
}
