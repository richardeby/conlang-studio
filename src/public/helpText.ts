/**
 * Every word of the public copy's Help panel (TopBar → Help, drawn by src/public/HelpModal.tsx), in one place.
 * Each sentence says what the screen really does: check the screen (and its code) before changing one.
 */

export interface HelpEntry {
  /** The name on the screen, or the problem in a visitor's own words. */
  title: string
  /** One or two plain sentences. */
  text: string
}

export interface HelpArea extends HelpEntry {
  /** A tool list under the area (the symbol editor's tools). */
  tools?: HelpEntry[]
}

export const HELP = {
  /** The top bar button: its word, and the hover text. */
  button: { label: 'Help', title: 'How to use ConLang Studio' },
  title: 'Help',
  close: 'Close',

  start: {
    title: 'Start here',
    steps: [
      {
        title: 'Make a language',
        text:
          'Tap Create your first language, or the + beside Projects. Give it a name, pick Invented language or ' +
          'Documented script, then tap Create project.',
      },
      {
        title: 'Draw your first symbol',
        text:
          'In the Library, tap Draw (the pen) and draw with a finger, a stylus or the mouse. Tap Save symbol, then ' +
          'under Transliteration keys type the key you’ll use for it, such as “a”, and tap Add.',
      },
      {
        title: 'Type with it',
        text:
          'Open Canvas, type that key and tap Add: your symbol goes on the line. Tapping its tile in the Quick ' +
          'Alphabet puts it in too.',
      },
    ] as HelpEntry[],
  },

  areas: {
    title: 'What each area does',
    items: [
      {
        title: 'Projects',
        text:
          'Your languages, each with its own symbols, numbering and keys. Tap one to open it, double-click its name ' +
          'to rename it, or use the trash icon beside it to delete it.',
      },
      {
        title: 'Library',
        text:
          'Your symbols, in four tabs: Alphabet, Numbers, Punctuation and Dictionary. Add one with Draw, Import image ' +
          'or Compose (which layers symbols you have into a new one), then tap its card to fill in its name, meaning, ' +
          'keys and notes.',
      },
      {
        title: 'Quick Alphabet',
        text:
          'Your letters at a glance, with rows of numbers and punctuation below, each tile showing its first key. In ' +
          'the Canvas a tap writes that symbol, in the Library it opens it, and + adds one from a picture.',
      },
      {
        title: 'Canvas',
        text:
          'Where you write: type with your keys and tap Add, or tap Quick Alphabet tiles. Text with no matching key ' +
          'shows as [? xyz] instead of a guess, and each line saves itself under Samples.',
      },
      {
        title: 'Reference',
        text:
          'A read-only overview: alphabet, numbers, punctuation, a vocabulary table and the symbols still unread. ' +
          'Unknown symbols keep their names hidden until you tap Show meanings, and Print makes a paper copy or a PDF.',
      },
      {
        title: 'Grammar',
        text:
          'Rule cards for word order, markers, tense or anything else, each with notes, examples and the symbols it ' +
          'mentions. They’re for reference: the app files and links them but never applies them.',
      },
      {
        title: 'Symbol editor',
        text:
          'It opens when you draw, redraw or edit a drawing. Undo and Redo sit with the tools, and on a touch screen ' +
          'two fingers pan and zoom.',
        tools: [
          {
            title: 'Draw',
            text:
              'Draw with a finger, a stylus or the mouse; each stroke becomes smooth curves you can reshape later ' +
              'with Edit. Line, Shapes and Erase sit beside it.',
          },
          {
            title: 'Redraw over a picture',
            text:
              'A picture you imported offers Redraw in its details. The picture shows faintly under the canvas to ' +
              'trace, and saving swaps it for your drawing, keeping its number, name and keys.',
          },
          {
            title: 'Select',
            text:
              'Tap strokes to pick them, or drag a box around them, then drag to move them. Merge keeps picked ' +
              'strokes together as one piece until you Split them; Copy and Delete act on all of them.',
          },
          {
            title: 'Break',
            text:
              'In Edit, tap a stroke, then Break. Tap where the cut starts and where it ends, and Delete section ' +
              'removes the part shown in red.',
          },
          {
            title: 'Duplicate',
            text:
              'In a symbol’s details, Duplicate makes a new symbol with the same drawing and name, ready to change. ' +
              'Its Made from link leads back to the original.',
          },
          {
            title: 'Add letters',
            text:
              '+ Add letters, in Select or the editor’s settings (under More on a narrow screen), brings in copies ' +
              'of your letters or words, picked and ready to move. The letters themselves don’t change.',
          },
          {
            title: 'Size and rotate',
            text:
              'With strokes picked in Select, the settings show a Size slider, from 25% to 400%, and Rotate, up to ' +
              '180° either way. The strokes follow as you slide, and letting go makes one undo step.',
          },
        ],
      },
      {
        title: 'Dictionary (“Typed as”)',
        text:
          'Words and phrases built from copies of your letters, so the letters stay as they are: tap New word, pick ' +
          'its letters in order, then shape them and save. Give a word a Typed as, and typing that whole word in the ' +
          'Canvas puts the word in.',
      },
      {
        title: 'Numbers and Punctuation',
        text:
          'Tabs for your digits and marks, which type like letters: give a number its digit in Typed as, and 25 ' +
          'types your 2 then your 5. On Punctuation, Between words sets what the Canvas shows between words: a ' +
          'space, nothing or one of your marks.',
      },
      {
        title: 'Font export',
        text:
          'Font turns the open language into a font file (.otf) that types with your keys and words. Squares gives ' +
          'every symbol the same width, as the Canvas shows them; Fitted makes each as wide as its drawing, plus ' +
          'the gap you set.',
      },
      {
        title: 'Save to file, Open file and Save all projects',
        text:
          'Save to file (the down arrow) keeps the open language, pictures included, in one file, and Save all ' +
          'projects, in About, keeps every language in one file. Open file (the up arrow) brings either back, as ' +
          'new languages beside the ones you have.',
      },
    ] as HelpArea[],
  },

  trouble: {
    title: 'Troubleshooting',
    items: [
      {
        title: 'My work seems to be missing',
        text:
          'Your languages live only in this browser, on this device: another browser, another device or a private ' +
          'window won’t have them, and a private window forgets them when it closes. Save a file to keep your work, ' +
          'and bring it back with Open file.',
      },
      {
        title: 'A picture won’t import',
        text:
          'Import image takes PNG, JPEG, GIF, WebP, BMP and AVIF pictures; SVG files are refused, even renamed. If ' +
          'a picture stays on “Reading image…”, this browser can’t open it: save it as a PNG or JPEG and try again.',
      },
      {
        title: 'The app is open in another tab',
        text:
          'Use one tab at a time. Each tab works from what it loaded, so changes in one don’t show in the other ' +
          'until you reload it, and edits in both can overwrite each other. If Delete my data says another tab is ' +
          'still open, close that tab and try again.',
      },
      {
        title: 'The browser cleared my work',
        text:
          'Browsers can clear what a site keeps: when you clear browsing data, sometimes when the device is short ' +
          'of space, and Safari after about a week without a visit. Save a file at the end of each session, so your ' +
          'work never depends on the browser alone.',
      },
      {
        title: 'Typing shows [? xyz]',
        text:
          'No symbol has that key yet, or two symbols share it. Open the symbol and add the key under ' +
          'Transliteration keys (Typed as, for words, numbers and marks), one symbol per key.',
      },
      {
        title: 'A tile is greyed out when picking letters',
        text:
          'New word and Add letters copy curves, so a picture without them can’t be picked. Open it in the Library ' +
          'and use Redraw to trace it first.',
      },
    ] as HelpEntry[],
  },
}
