# Design system (Apple HIG conventions)

The source of truth for the app's visual tokens. **Read this before touching any UI.** Every value
derives from the [Apple Human Interface
Guidelines](https://developer.apple.com/design/human-interface-guidelines/layout). The tokens live in
`src/theme.ts`, and a spacing or radius number is never hardcoded in a screen.

The Figma file linked from [CONTRIBUTING.md](../CONTRIBUTING.md#design) draws these tokens as variables
of the same names and is the visual reference; when it and this document or `src/theme.ts` differ, the
code is right.

## Spacing (8pt grid)

`space` in `theme.ts`. Every margin and padding comes from here, never a loose number.

| Token | pt | Typical use |
|-------|----|-------------|
| `xs`  | 4  | gap between icon and label, fine adjustment |
| `sm`  | 8  | short gap between elements |
| `md`  | 12 | inner padding of a row or control |
| `lg`  | 16 | **the standard content margin** on Apple mobile, card padding |
| `xl`  | 24 | separation between blocks and sections |
| `xxl` | 32 | large breathing room (top of a screen, hero) |

Apple's rule puts the horizontal content margin on mobile at 16pt. The app uses **24 (`xl`)**
deliberately, which is roomier. That is the app's standard, and it is not mixed with 16.

### How wide things are drawn

A tablet, a foldable and a split window have more width than the app has to say, and a window can have a
side inset, where the system covers a strip on one side alone. `layout` in `theme.ts` holds the widths
and `hooks/useWindowLayout.ts` is the one place that turns a window and its insets into padding. A
screen, a sheet and a list ask it for a measure and never read a side inset or a cap themselves.

| Token | pt | What it holds |
|-------|----|---------------|
| `column` | 600 | a screen's content, its two gutters of 24 included, and the panel of a sheet |
| `step`   | 500 | the field and the action of a screen that asks for one thing, and what a sheet holds, with the gutters outside |
| `drawer` | 320 | the menu, over the inset of the side it opens from |
| `list`   | 360 | the list that stands beside its detail, its gutters outside |

- **A phone keeps every style it has.** The widths act from 600 of usable width, and in any window with a
  side inset. Everywhere else the hook answers undefined, so nothing is added to a style
  (`windowScreens.test.tsx` holds one screen of each kind to the containers it had).
- **Every width is centred in the usable width**, the window less its two side insets, each counted for
  what it is. A closed foldable can have 84 on one side and nothing on the other, so the middle of the
  content is not the middle of the window.
- **A fill runs to the window's edges and what a person reads or presses does not.** The background, the
  scroll area, the header, the price band, the tab bar and the scrim cover the strip under an inset. Text
  and controls stop at it.
- **The step is for a screen that asks for one thing**, a payment, a form or the first run. `Screen` takes
  it as `measure="step"`, and every other screen is on the column. `screenMeasure.test.ts` holds the
  list, so a new form is added there.
- **A list that scrolls by itself pads its content, never the list**, with `useColumnSides`, so it scrolls
  from any point of the window and its indicator stays at the edge. What stands over it (the search, the
  sort, the letters) takes the same sides.
- **A size worked out from a width takes the width it is drawn in**, from `boxWidth` or from `onLayout`,
  never the window's: the swatches, the word grid, the photo to adjust.
- **The scanner's square fits the height it gets.** It is 240 in the middle of the camera where that and its
  line fit. In a short area, a phone lying down or half a window, the gap to the line closes to 12, the
  square goes up to 12 from the edge, and only then it shrinks, to no less than 88. `finderIn` in
  `ScanScreen` answers all three, and the hole in the black and the four corners take the same numbers.
- **The photo to adjust gives way to its actions.** The circle takes the smaller of the width and the
  height left over the words and the two buttons, up to 360. From 512 wide and under 600 high the buttons
  stand beside the photo, in a column of 240. In a narrower window under 480 high they share a row at any
  text size. The words go, and each label keeps one line, in a window lower than they need at the text size,
  180 and 170 for each unit of it in those two arrangements and 260 and 220 in the tall one, or the largest
  sizes would leave no circle. The stage reads its box from `onLayout` and asks for a height of its own,
  never the one it was given, so it can grow back.
- **A fold or a turn keeps the screen, a new display density does not.** On Android the activity handles a
  new size itself, so what was typed, the focus and the keyboard stay. `density` is left out of
  `configChanges`: with React Native 0.86 a density handled in place leaves text measured for the old one
  and drawn cut short, amounts included, and an open sheet keeps the old width. The activity is made again
  instead, which loses what was typed and draws every figure whole. A foldable whose two displays differ in
  density, and a change of Display size in the settings, both take that path. React Native 0.87 measures text
  by density (react-native#57084), so an upgrade is when to measure this again. `androidActivity.test.ts`
  holds the list.

### A list beside its detail

In a window with room for both, History and the asset's own list show the payments on one side and the
chosen one's detail on the other (`historyPanes.test.tsx`). Every other window keeps the detail in a sheet.

- **The form is one answer**, `panes()` in `useWindowLayout.ts`, from the window's own width and height
  and the text size: 840 by 560 or more, with body text drawn at up to 1.36 times its size. It never reads an inset, which moves with the
  way a device is held and would change the form of a window that did not change size. The insets only move
  the widths. The list has 360, the gap and the outer gutters are 24, and the detail has the rest up to 500.
- **Each side groups its rows by its own width**, which `HeldWidth` hands to `useSideBySide`. A sheet over
  both goes back to the window's.
- **Nothing is chosen for the person.** Until a row is touched the other side says to choose one
  (`history.choose`). A new payment, a refresh, a next page and a fold keep the choice, by the payment's id.
- **The choice ends** when History is left, the app locks, the wallet changes or the payment's row leaves the
  list, and nothing takes its place. It is gone in the frame that brings the lock, since the detail is no
  Modal and nothing else would close it under the PIN. A row that leaves under the note's editor or the
  receipt waits for that sheet to close, so a read of the list never takes the text being typed.
- **The detail is drawn once**, beside the list or in the sheet. The note's editor and the receipt stay in
  the sheet in both forms, and closing one beside the list keeps the payment. A payment a link finds that the
  list does not hold opens in the sheet and marks no row. One found with a sheet already over the detail is
  dropped, and the detail stays.
- **A window that changes form keeps the list, the sheet and what they hold.** Going to one side, the detail
  opens in its sheet only with no other Modal up, or the choice ends. Going to two, a chosen row that fell
  outside the list is brought back once, with no movement.
- **The status bar's tap belongs to the list.** iOS scrolls neither of two scrolls that both ask for it, so
  the detail's has `scrollsToTop={false}`.

### Vertical rhythm

- **Header to first content** is the container's margin (`space.xl`) and nothing else, on every
  screen. A `paddingTop` on the first block stacks on that margin, and 24 plus a 32 padding reads as a
  56pt gap.
- **Between sections** (balance, buttons, list) the gap is `space.xxl` (32), consistently.
- **Inside a group** (label, value, caption) the gap is `space.sm` (8), set as a `gap` on the
  container, with each text on the leading its size pairs with (`font.leading`) so the spaces read
  as equal. Two texts take a larger size's leading on purpose, both in the price band: the period, a
  `caption` on the 24 of the price across from it, and the "out of date" word, a `caption` on the
  name's 24, so the band's two columns pair line for line (`priceStrip.test.tsx` holds the pair). Each
  names the size it borrows from in `leadingOf`.
  Never a `lineHeight` equal to the font size: iOS draws a line into a box exactly that tall and
  cuts what rises above it, which on Home took the top off Hindi vowel signs, Thai tone marks and
  Vietnamese stacked accents, and the digits on the same line with them. `rules.hugLineHeight` in
  `scripts/design-metrics.mjs` holds that at zero.
- **Control height** of a button is `minHeight: touch.action` (52), and of any other target
  `touch.min` (44), declared rather than computed. The `paddingVertical: 14` in a button is breathing
  room and nothing more. Padding cannot guarantee the height, because a box is as tall as its **line height**, not its font size, and a sum
  such as 14 + 16 + 14 assumes the text stays 16pt and the device never scales type. A declared
  floor holds when neither assumption does.
- **Selector height** (a segmented track, a picker row or a text field) is `touch.selector` (48),
  shared so stacked choices read as one column. The track's segments come out at 40 and reach 48 of
  touch through a 4pt `hitSlop` above and below. Selectors sized by their content do not line up, and
  on the receive screen three of them measured 33, 34 and 48pt. A field and a picker row also share
  their 16 of side padding, so text stacked across them starts on one edge.

### A title and what follows it

One rule, in `rhythm` in `theme.ts`, for every screen.

| From | To | Token | pt |
|------|----|-------|----|
| A native header, or the top of a step | first content | `headerToContent` | 24 |
| A title | its subtitle | `titleToSubtitle` | 8 |
| A title, or the subtitle closing it | first block | `titleToContent` | 24 |
| A one-line hint under a header | first block | `hintToContent` | 16 |
| The last group of a form | its action | `groupToAction` | 32 |
| A section's muted label | the list under it | `sectionLabelToList` | 12 |
| One section | the next | `section` | 32 |
| A search field | its list | `searchToList` | 8 |

A title the screen draws itself is `ScreenTitle` (`title`, `subtitle`, `figure`, `onBack`, `centered`, `alone`,
`identifier`), which owns the space inside and below it and takes no style, so a screen cannot choose its own. A
centred screen passes `centered`, and its group ends at `groupToAction`, since what follows is the
action. `figure` is the amount a word such as charge mode's Paid speaks of, which stands in the title's
group. `alone` is a word that is all a box says, with no space kept under it. A pushed screen's title stays the native header's (`HeaderTitle`), and charge mode, which stands
outside the navigator, draws the same piece beside Exit, after `BackButton` on the receipt. `searchToList` is 8 because
a row's own 16 of padding makes up the 24 under a title; a list that opens on a section label, which
has no padding, adds that 16 itself, as Currency does.
A step inside a navigator whose header carries its title takes `headerTitled` and passes no `title`,
so one title shows and the subtitle and the action stay where they are.

## Corner radius (per component type)

`radius` in `theme.ts`. Apple uses **different radii per type**, and the hierarchy is intentional
rather than free aesthetics.

| Token | pt | Component |
|-------|----|-----------|
| `sm`  | 8  | very small controls |
| `md`  | 12 | **buttons**, chips, the segments inside a segmented control |
| `lg`  | 16 | **inputs, dropdowns, cards and panels**, the segmented control's track |
| `xl`  | 20 | large containers, sheets (top corners) |
| `xxl` | 28 | a large full-bleed panel or sheet, such as Home's asset panel |
| `full`| pill | status pills, avatars, capsule controls, Convert's Min and Max |

**A button (12) is not a card (16).** Give both the same radius and the hierarchy disappears.

**Nested corners are concentric.** A shape inside another takes the outer radius minus the padding
between them, so the two curves stay parallel. The segmented track is 16 with 4 of padding, which is
why its segments are 12. A radius that ignores the padding looks pinched at the corners.

**Inputs use 16 (`lg`), not 8.** Every field in the app is `Field`, at `radius.lg` on
`surfaceVariant`. A field or dropdown reads as a content card, not as a tiny control, and keeping them
all at 16 is what makes it consistent.

**Continuous curvature (squircle).** Every rounded rectangle carries `borderCurve: 'continuous'`
alongside its `borderRadius`. iOS uses the continuous curve natively rather than RN's default
circular corner, and without this the rounding does not match native apps. (Circles at `radius.full`
do not need it, since curvature does not change on a perfect circle.)

## How this is enforced

1. **This document.** Read before changing any UI.
2. **`theme.ts`.** The single source, so screens import `space` and `radius` rather than typing
   numbers, and read colours through `makeStyles` and `useColors`.
3. **ESLint, in CI.** In `src` and `App.tsx` these are errors:
   - a raw number in `borderRadius`, which forces `radius.*`;
   - `borderWidth`, `borderColor`, `borderStyle`, every side of them, physical and logical, the
     `outline` family and `boxShadow`, quoted or computed, in any file but `theme.ts`, which defines
     the row divider, the one line allowed;
   - a raw colour: a hex, `rgb()`, `rgba()` or `hsl()` string anywhere, a colour's name where a colour
     goes, except in `theme.ts`;
   - importing `palettes` or `themes` from `theme.ts`, outside the files that pin the dark one;
   - importing `Switch`, `Text`, `TextInput`, `ActivityIndicator` or `Alert` from React Native.
4. **The ratchet, `__tests__/designRatchet.test.ts`.** It counts what a line of lint cannot see,
   through `scripts/design-metrics.mjs`: an input outside `Field`, a switch outside `Toggle`, a search
   outside `SearchField`, a title outside `ScreenTitle` and `HeaderTitle`, the PIN's round key outside
   `PinScreen`, a keypad outside the app's two (found by its delete key), a margin, padding or gap written
   as a number. A number that falls lowers its line in the same commit.

`__tests__/designGates.test.ts` plants each mistake and sees it refused through the config CI runs,
beside a control that passes. A file that cannot meet the outline rule yet goes in
`scripts/design-pending.json`, is spared that rule and no other, and leaves when it is fixed: the
test fails on a listed file that is already clean, the count is under the ratchet, and the list ends
empty.

Spacing is a ratchet at zero and not a lint rule. A padding that answers to a touch floor instead of the
spacing scale is `touch.actionPad`.

A visual change is reviewed by eye as well. Everything above reads the source, and a screen can pass
all of it and still look wrong, so a change that touches a screen attaches a before and an after
photo of it, on Android and on iPhone, and the reviewer looks at them. How to take them, the screens
Android blocks with `FLAG_SECURE` included, is in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Typography

`font.size` in `theme.ts`. Apple uses the **Dynamic Type** scale (SF Pro), and the app's is close. Pick
the token by its semantic role, not by the pixel:

| Token | px | Role (iOS equivalent) |
|-------|----|-----------------------|
| `xs`      | 11 | tab bar label, smallest caption (Caption2), the uppercase unit or chip inside a control (`microCaps`) |
| `sm`      | 14 | label, caption (Footnote/Subheadline) |
| `base`    | 16 | body, button text (Body/Callout) |
| `lg`      | 18 | secondary value (fiat) |
| `xl`      | 20 | section title (Title3) |
| `xxl`     | 24 | title (Title2) |
| `xxxl`    | 28 | an asset's balance, through the `titleLarge` role of `Txt` (Title1) |
| `display` | 40 | brand hero (the balance), above the 34pt Large Title deliberately |

**The typeface is the system's** (San Francisco or SF Pro on iOS, Roboto on Android). No family is
bundled, since SF Pro is licensed for Apple platforms only. Weight comes from `font.family.*`, which
are **style fragments** (`{ fontWeight }`) that are **spread** into a style, not a `fontFamily`.

```ts
label: { fontSize: font.size.base, ...font.family.semibold }
```

See [Apple HIG, Typography](https://developer.apple.com/design/human-interface-guidelines/typography).

### Large text

Type scales with the system text size, up to about 3.1 times at the largest iOS accessibility size
and 2 times on Android, and every screen is checked at both.

- **Text and TextInput are imported from `components/Text`, never from React Native** (a lint
  error). The native side measures every text again when the size changes with the app open, but the
  next render React commits brings back the old measurement of each text it did not render again, so
  the glyphs grow inside their old boxes and stay cut until the app is reopened. The app's `Text` and
  `TextInput` are keyed by the font scale, which makes each a new one, measured at the size it draws.
  A field keeps its value, which is the caller's state, and loses its focus, so a size change made
  while typing closes the keyboard. An animated text, which is not the app's `Text`, takes
  `key={...fontScale}` from `useFontScale` itself (`ReceivedOverlay`), and that key is all the font scale is
  for outside `components/Text`.
- **From Android 14 no one multiplier gives the size a text is drawn at.** The system grows small type more
  than large type, by a table that changes between releases: at 200%, 14 is drawn at 26 and 40 at 47, and at
  130% a 40pt figure does not grow at all. Nor is the scale always enough, since type of 14 grows more than it
  from 105% to 150%, to 22 at 150%. `useTextSizes` (`components/Text`) answers for each size. The numbers are
  the device's own (`specs/NativeVoltzTextSize.ts`, read by `src/textSize.ts`), asked again at each text size.
  On iOS, before Android 14 and where the native side does not answer, it is the multiplier.
- **A room held for a text is worked out from those sizes, never from the font scale** (a lint error). It
  names the size of the text it stands for and passes the cap that text has:
  - a line with a leading takes `line(font.size.sm, font.leading.sm, cap)`, and an empty place kept for one
    takes the same, so nothing moves when the words come;
  - a line without one takes `drawn(font.size.lg, cap) * font.naturalLine`, and a width in ems `drawn` alone;
  - a text on a larger one's leading counts by the larger size, the one it names in `leadingOf`;
  - a width shared by a label and its figure is divided by `growth(font.size.base)`, the text of a row;
  - a room that never goes under the default text size's reads `atLeastDefault(sizes)`.

  A piece that holds room for its own texts reads `useProvidedSizes`, which answers what they draw by outside
  the provider too. The box of a money figure is as tall as its line, and React Native rounds the line up to a
  whole pixel, so `EntryFigure` asks for a pixel less with `heldLine`. A line that passes its box takes the
  figure down to the 4pt floor.
- **A leading keeps its ratio to its type at every text size.** Android grows the two by their own places in
  the table, which would take body text from 1.5 to 1.29 at 200%, so the app's `Text` asks for the leading
  that draws at the ratio written. A cap on a text holds its leading too, which React Native does on iOS alone.
  A text on the leading of a larger size, such as a figure with its unit or
  a caption on the line of what stands across from it, names that size in `leadingOf`.
- **A glyph inside a shape of fixed size caps its scaling** with `maxFontSizeMultiplier`, from
  `textScale` in `theme.ts`. Keypad digits stop at `keypadMax` (1.4), as the system keypads do, which
  keeps a 24pt digit inside a 44pt key; an avatar's initials are drawn to the disc and stop at
  `badgeMax` (1). The words typed on Import and their numbers stop at `crowdedMax` (2), past which the
  longest one no longer shows whole in its field. Titles and every other text keep scaling, save over a
  keypad and in the answer of a receipt's check. Where `useSideBySide` answers false, the amount typed on the charge screen and in the amount
  sheet stops at `aboveKeypadMax` (2), the charge title with it, and the sheet's title stops at
  `sheetTitleMax` (2.5), since the keys under them keep 44 and the button its whole size, and a taller
  line leaves the amount no room on a 375 by 667 window.
  On the screen that checks a receipt the title of an answer with an amount stops at `answerMax` (2), the
  amount with it, and from there the mark over them is the small one, so that both are whole before anyone
  scrolls. A title there with no amount under it keeps scaling, and so does every other text.
- **A money figure is drawn by `Figure` or `Amount`** (both in `Amount.tsx`), never by another text.
  `Figure` is a `Txt` on one line that shrinks to fit, and it gives way in a row (`flexShrink` 1,
  `minWidth` 0): React Native's default `flexShrink` is 0, so a figure beside a label that keeps its
  width is laid out at its full width past the row's edge and cut, with nothing left to shrink. Every
  box between a figure and its row gives way too, or is capped at a share of the row, which
  `FigureRow` does for every row that pairs a label with a figure (below). `Amount` draws the value
  and its unit as one paragraph so the two shrink together and never part. The amount typed on the
  keypad is `EntryFigure`, the same paragraph at 40 with its currency or its unit muted at 18, and
  muted whole while nothing is typed. A charge's code and its Paid draw their amount with it too. The floor is the platform's 4pt; the
  New Architecture parses `minimumFontScale` but its text layout on both platforms reads only an
  absolute minimum, so the prop does nothing. On iOS the fit compares the text with its frame in height too and a fixed line height never shrinks, so a frame a rounding error short would fall to that floor; `Figure` keeps the line half a point under the box it holds. `rules.figureOutsidePrimitive` in the design ratchet
  counts a formatter's output written into any other text and holds it at zero; an amount inside a
  sentence ("2 000 sats ready to claim") is prose and wraps between words, and its digits cannot part
  since the formatters group them with a no-break space.
- **Android breaks a drawn line where React Native measured it.** From Android 15 a `TextView` in an app
  that targets it breaks on the ink of the glyphs, while React Native up to 0.88 measures by their
  advances. A label a pixel wider in ink wrapped when it was drawn, and "Add amount" read "Add", with no
  ellipsis. `AppText` in `styles.xml` turns the ink rule off for every text, as React Native does itself
  from 0.89.
- **A label never breaks inside a word.** Text breaks a word that is wider than the line on its own,
  so at the largest sizes a menu label read "recuperaç / ão". A label that holds words people read
  takes `wholeWords` (a prop of the app's `Text`, passed through `Txt`): it wraps between words as any
  text does, and when a line break lands inside a word it lowers its own font size by the share of
  the word that fit, until the word fits whole, never below the default size. When the word it came
  down for leaves the screen it starts over from the full size, so a short title never keeps the size
  a long one needed. A label that came down starts over too when the window changes width, and once more half a second after
  the last change (`useFitRound`), since a fold reaches the window, a sheet's own window and the padding in
  separate passes, and a word broken in the strip between two of them would keep its label small. A label in capitals (`SectionLabel`) is read in capitals, as its lines come back.
  It shrinks by size and not by `maxFontSizeMultiplier`: React Native's text measure cache tells
  layouts apart by size and multiplier but not by that cap (`TextMeasureCache.h`), so a cap alone
  draws the smaller glyphs in the box measured for the larger ones, measured on the simulator as a
  two-line label in a row three lines tall. Menu rows, History and the asset activity, the
  detail rows, the wrapping button labels and every sheet's title but `AmountSheet`'s, one line that shrinks, use it; an address or a hash never does, since it fits
  only by breaking. A `ScreenTitle` keeps its words whole on its own, and one whose title is an
  address or another identifier passes `identifier` so that only that title may break anywhere, as a
  question of `ConfirmSheet` does when its title names a domain or a wallet with no name. Thai,
  Chinese and Japanese titles wrap where the system breaks them, at full size, since they are written
  without spaces. Korean is written with them, so iOS is told to keep its words and the title shrinks
  for one that still breaks; Android breaks Korean between any two syllables at every size, and there
  a title wraps as the system does. A `SegmentedControl` label is never cut with an ellipsis: it wraps
  between words, every segment grows with the tallest, and with more than three segments the labels
  stop at twice the default size (`textScale.crowdedMax`). Its labels share one size, the smallest any
  of them came down to, since a word drawn smaller than its neighbours reads as a lesser choice. A
  title and a segment's label may go below the default size, down to `textScale.wordLeast` of it, for
  a word that is wider than its line at the default size too.
- **A label and a money figure share a row through `FigureRow`** (`components/FigureRow.tsx`), and
  no screen pairs them by hand. React Native's default `flexShrink` is 0, so a label that keeps its
  width beside a figure that gives way leaves the figure a few points at the largest sizes (a
  confirm figure drawn at a tenth of its size in pt-BR, none at all in Turkish), and a label that
  shrinks from its own width shrinks in step with the figure and still takes most of the row.
  `FigureRow` owns both halves of the rule. While the width it is drawn in holds `textScale.sideBySideFrom`
  (300pt) times the growth of body text (`useSideBySide`), as a 375pt or 402pt iPhone does up to its
  second largest standard size (1.235) but not at the largest (1.353), and a 411dp Android at 1.3,
  the figure side keeps its own width up to `cap` (60% by default, 65% on Home's asset rows, 70% for
  the price beside its change) and never shrinks, and the label grows into the rest and wraps there,
  whole-word when it is a string. That width is the window's on a phone, stops at the column in a wider
  one, and in the menu is that of the phone the menu would fit. Below it the figure goes under the label and each has the
  row to itself. Inside a box that sizes itself to its content, as the incoming banner's pill, the
  row passes `hug`, so neither it nor the label grows into free space and the pill stays as wide as
  what it says. `figureFirst` puts the figure ahead of its label,
  as the price card does with its change. The price card's own label turns at that width too, from one
  line with a middle dot to the name over the currency, and under a scrub from the date and time to the
  date over the time, so it has as many lines while the chart is read as at rest and the chart never
  moves under the finger. `priceCardHeight` counts those lines for the asset screen's placeholder.
  A value that is not money in the same list of rows (the
  network, the arrival, the date, the time a quote is valid) goes through it too, so a card regroups
  as one. Every such row uses it: the Send review, the cross-chain review, the transaction detail,
  History and the asset activity, Home's asset rows, the asset picker, the Send balance, the price
  card, Home's price band, the Convert fields and confirm sheet, a stable quote's rows, the incoming
  banner and the stable rewards and payouts. A menu row's value is a setting, not a figure, so `MenuRow` pairs it
  with the label itself. Beside the label the value is capped at 50% of the row, and below the width
  above it goes under the label, `space.xs` apart and at the same start edge, in the column between
  the leading icon and the trailing mark. A row without a value is drawn the same at every size. A
  value that is an address or a link has no words to wrap at, so a row passes `valueIsAddress` and it
  stays on one line, cut in the middle, on both sides of that width, as the payment link row does. An
  asset row's name takes up to two lines when stacked, all asset rows growing alike since the drag
  moves them by whole slots.
- **Other rows regroup at the same width.** Home stacks Send, Receive and Scan across the screen
  below it, and the company domain request stacks Copy key and Share, each across the screen. A
  button's icon and label row is capped at the button's width, so the label shrinks or wraps inside
  it rather than running past the edge. A half-width button that cannot wrap between
  words takes `singleLine`, so its label shrinks on one line, and a header with a control across from
  its label wraps, so the control drops under it instead of leaving the screen. The charge header goes
  further below that width: its title keeps one line that shrinks to fit, with Exit under it at the
  end margin and at its full size, since a title on two lines would take the height the amount is
  read in. Import's word grid goes to one column, each word across the grid. Send's Paste, Scan and
  Contacts, and the tag button under them, each take a row across the screen, with `space.lg` at the
  sides. A row with a control beside its text (the received allowance's Cobrar, the balance card's
  link and actions) stacks the control under the text below the same width, across the row, so the
  text keeps the whole width. An authorization row's status is a label and not a control, so it goes
  under the text at its own width, on the start side.
  A group that regroups is drawn with `Regroup` (`components/Regroup.tsx`), which mounts it again on
  each side, since a view kept across a live size change carries its height in the column as its
  width in the row and pushes the control off the screen. What must stay mounted, as Import's fields
  with a phrase half typed, turns without it, and then takes its share by a `width` and never by a flex
  basis: Yoga works a percentage basis out once and keeps the points, so a phone unfolded with the
  screen open drew three words to a row.
- **Everything a footer draws above its actions goes inside one `FooterAnswer`**, summary and answer
  together, so the actions stay on screen and in the accessibility tree at every size, and the answer
  to an action is drawn where the person is looking when they tap it, never in the body.
  `FooterAnswer` grows with what it holds up to a third of the window and scrolls inside past it.
  Where the summary's rows stack it takes that height alone, so the answer stands before it there
  (the batch list). What a person presses, such as Import's word suggestions, is an action and stays
  outside. A footer under a keypad is an exception: an answer there would take its height out of the
  keys, so the charge screen says a failure in the line under the figure, where the conversion
  stands, and its footer holds Charge alone. What became of a card on the charge screen is another. It
  takes the place of the line that waits for the payment, under the code the customer is looking at,
  and `useRevealAnswer` scrolls it above the footer through `Screen`'s `scroller`.
  `footerAnswerSource.test.ts` reads every `footer=` and fails on anything but an action left
  outside it, and on a second one drawn at the same time. An answer drawn in the body is held by the
  screen's own test, since a source scan cannot tell it from a state of the screen.
- **A field keeps room for what is typed.** `Field` holds its input to four ems at the size it
  draws, the capped one when the caller caps it, and a trailing piece that would leave less wraps onto
  a line of its own inside the box, as the address sheet's domain suffix does at the largest sizes,
  where the suffix alone would fill the box and leave the typed name no width.
- **A placeholder is one line.** What does not fit ends with an ellipsis, on Android as on iOS, where
  the system does it. Android would break it, and draw half of the second line over the box's edge. The
  cut falls between words, or between letters with their marks (`lettersOf`) in a script with no spaces.
  With TalkBack on it stays whole, since that is what an empty field is read by.
- **Every sheet scrolls what it says.** A few sentences and two buttons can pass the cap at the
  largest sizes, so `Sheet` puts its children in a `SheetBody` under the grabber, which stands still when they
  fit and brings the focused field above the keyboard. `ownScroll` takes that scroll away from a sheet
  that keeps a part still, holds a virtualised list, or swaps one body for another, and that sheet
  brings a `SheetBody`, a list or a `ConfirmBody` itself. `sheetScrollSource.test.ts` reads every
  `<Sheet>`, holds the list of those that do with the reason, and fails on a scroll inside the
  default one.
- **A sheet that opens on a field takes the keyboard through `useFocusOnShow`**, never `autoFocus`, which
  runs before the sheet's window is on screen. The hook asks 150 ms after `onShow`, since at `onShow` itself
  Android drops the request and leaves the focus, and once more when no keyboard came. The lightning address
  sheet alone does it another way: its field is mounted again, with `autoFocus`, once the sheet is shown.
- **A centred screen scrolls without being asked.** `layout="center"` holds a message and its buttons,
  and centring pushes what does not fit past both edges, so the last button would have no way back. The
  scroll stands still while the content fits. `plain` and `padded` scroll only with `scroll`, since a
  list may be inside them. A component that draws one of several screens gives each centred one its own
  `key` (`centredScreenSource.test.ts`), so each opens at its top. `screenMeasure.test.ts` holds the closed
  list of the bodies that stand still, those that host a list or are a drawing or a few rows, since
  anything else can pass a short window.
- **The drawer's scroll starts at the safe area.** It has no header to hold the top inset, so the scroll
  itself takes it as a margin and its rows are cut there. As padding inside the content, which is where
  the library puts it, the inset goes up with the rows and they pass under the status bar's clock.
- **A wallet card follows the text** (`walletCardHeight`), 68 at the default size plus what the name's
  and the id's lines grow by. Every card is as tall as the others, since the drag moves them by whole
  slots, and the rows that stand in while the list loads take the same height.
- **A word in the native header keeps its size**, since the bar keeps its height and cuts a taller
  line. On iOS it is the system's own bar button (`unstable_headerRightItems`), which iOS shows large on
  a long press at the largest text sizes. A view drawn in the bar gets no such preview: one carrying
  `accessibilityShowsLargeContentViewer` showed none on iOS 26. On Android it is drawn
  under `textScale.headerActionMax`.
- **A pushed screen's title is the app's text** (`HeaderTitle`), since the native header title keeps
  the box it was laid out in and cut its glyphs at Android's 1.3. It follows the system size on one
  line, as a header, and shrinks to the room between the back control and the other side.
- **Android's tab bar grows with its labels**, by their extra leading over the 49pt bar and above the
  bottom inset, so at 200% they stay off the gesture bar. On iOS the navigation library draws the tab
  labels at their own size and shows them large on a long press, as UIKit does, so the bar keeps its
  height there.

## Icons

Apple's rule for SF Symbols is that **an icon follows the text beside it**, sized close to the
adjacent font, with a weight matching the text's. There is no separate icon scale, since the size is
contextual.

- An inline icon beside a 14pt label sits around 14 to 16; beside 16pt body text, around 18 to 22.
- A `Notice`'s icon is 20 and opens its row at the default text size, over a body's first line by two points and
  in the middle of a caption's. A larger text takes it along up to one and a half times
  (`textScale.noticeIconMax`), in the middle of the first line. The leading of that line is read off the first
  `Txt` the notice is given, so a notice opens with one.
- An icon in a `GradientButton` is 18. Send and Receive, the two actions a wallet opens on, draw theirs at 22
  with a stroke of 3. `buttonIconSource.test.ts` reads every one.
- Inside a selector, a mark follows the label the same way, 16 in a segment beside its 14pt label
  and 20 on a picker row beside its 16pt value. The same mark at 24 on a row makes the network list
  look louder than the coin chosen above it.
- A tab bar icon is 24 to 28.
- A standalone feature icon, such as scan, is larger, around 30 to 34.
- **A 44 by 44pt minimum touch target** for any tappable icon, through a container of at least 44 or
  through `hitSlop`. `Touch` builds the 44 in as a floor. In a row that hugs its text, such as the
  Home balance label, the icon is drawn smaller with `size` and reaches 44 by hit slop, since a 44pt
  box would set the row's height. A `Touch` laid across (`flexDirection: 'row'`) sets
  `alignItems: 'center'` itself, because the floor's own centring then runs along the row and the
  content rides at the top of the box.
- **A second mark in a tab's header stands beside the bell and never moves it.** The bell keeps the content's
  gutter in every tab, and the marks are `space.lg` apart, half of it inside each target. Each target is 44 by
  its own padding, with no `hitSlop`, which would reach over the one beside it. The two are 100 wide, and a 320
  wide window leaves 102 at each side of the logo.

See [Apple HIG, Icons](https://developer.apple.com/design/human-interface-guidelines/sf-symbols).

## Colour

Two palettes in `theme.ts`, `palettes.dark` and `palettes.light`, with the same keys. The Bitcoin
orange (`primary`) is reserved for calls to action and emphasis. Orange never goes on secondary text
or a label, where it competes with the actions. Secondary text and labels use `textSecondary`.

**A screen reads the theme in front, never a palette.** Styles come from
`makeStyles(colors => ({ ... }))`, which returns a `useStyles()` hook cached per theme, and a colour
used outside a style sheet comes from `useColors()`. `useTheme()` adds what is not a colour: the
status bar's style, the keyboard's appearance (iOS only; an Android keyboard follows the phone's own
mode, which no app setting reaches) and the inset of an image well. Importing `palettes` or
`themes` is a lint error outside the few files that pin one on purpose (`FIXED_PALETTE_FILES` in
`.eslintrc.js`). The theme is picked under Appearance (Dark, Light, Same as system), is Dark until the
person picks, and is kept per device. A save that fails still applies the choice for the session.

**What stays dark in both themes.** A pinned subtree sits in `<ThemeScope name="dark">`:
- the splash and the native launch screens, which come before the stored choice is read;
- the camera, its header and its status bar, since a viewfinder is dark whatever the theme;
- the address card and the receipt, which leave the app as images and must not depend on a setting
  of the phone that drew them (`palettes.dark` read directly).

**What stays white in both themes.** The paper receipt (`PaperReceipt`), since paper is white: black
text on `qrSurface`, from `palettes.light` read directly, with no grey, line or fill between the two,
which a thermal head cannot print. Its wordmark is the brand orange on a photo and black only on
printed paper, whose head has one ink.

**Ink and fill.** The brand orange and green are the same fill in both themes, under black content
(`onPrimary`). On a light ground they stand under 4.5:1 as text, so each has an ink, `primaryInk` and
`dollarInk`, which is the fill in dark and a darker shade in light. `useAccent()` returns both:
`accent` is the ink, for a word, an icon or a mark on the page, and `fill` is the fill, for a shape
with black content on it (a checked box, a success badge, the received payment's check) and for the
wordmark, which is the brand orange everywhere and never white. In the light theme a flag sits inset
on a light grey well (`imageWell`, `imageWellInset`), and a code keeps its white frame (`qrFrame`) in
both themes, on a card that is light grey in light, so the frame never melts into the page. A code that a
tap enlarges is `EnlargeableCode`, on Receive and on the charge screen, but for its two columns.

`__tests__/themePalettes.test.tsx` measures every ink on every ground in both palettes at 4.5:1. The
dark palette keeps three pairs it had before the light one, each pinned at its figure: the green ink
on a card (3.82:1), on a raised row (3.32:1) and on a sheet (4.24:1). The light palette meets the
line on all of them.

**Dollar mode repaints the accent, not the palette.** `useAccent()` returns the green while the
dollar wallet is on and the orange otherwise, so a link or call to action reads its colour from the
hook and never from `colors.primary` directly. Warnings and chosen options keep the
orange `primarySoftSurface` in both modes, since a warning tinted green would read as news about the
balance.

**Content on the orange is black.** `onPrimary` is what sits on the primary orange, or on the green
that takes its place in dollar mode: a filled button's label, icon and spinner (`onPrimaryTrack` for
the spinner's track), a checked box, a success badge, the received payment's check. White is the
usual look for an orange button and does not hold here: it stands 2.36:1 to 3.56:1 on the orange
gradient, under the 4.5:1 WCAG 1.4.3 asks of text, and at its lightest stop under the 3:1 1.4.11
asks of an icon. Black stands 5.90:1 to 8.90:1 on the orange and 4.61:1 to 5.95:1 on the green, so
the black is a decision, not something to put back to white. `__tests__/onPrimary.test.tsx` holds
the figures and lists every place that draws `onPrimary`. White that sits on any other fill has a
token named for its place, so it keeps its look: `toggleThumb` on either track of the switch,
`onDanger` for the minus on a red remove badge, and `spinnerTrack` under the spinner of a secondary
or danger button.

**Colour is never the only sign of the mode.** Home names dollar mode by what it does, in the line
under the balance: "Bitcoin you receive turns into dollars", or, while sats sit under the conversion
minimum, how many are waiting to turn into dollars. The line opens the dollar wallet screen. It
stays when the figure is toggled to the local currency, and when no rate has loaded and the hero
falls back to sats, since either would otherwise leave only the green to say the mode is on.

**No outlines.** No card, field, sheet, chip, button, list group or any other component has an
outline, in any state, focus included. Surfaces separate by fill and space, in three steps above the
ground: `surface`, `surfaceVariant` and `surfaceRaised`. The one line left is the divider between two
rows of a list, which comes from `dividerBottom` or `dividerTop` in `theme.ts`, and a row at the end
of a group has none. A ring or a viewfinder is a graphic and is drawn as a shape (`Ring`, SVG), so the
rule has no exception.

Without a line, a state has to be carried by something else, and it is never colour alone:

| State | Fill | Beside the fill |
|-------|------|-----------------|
| Field in focus | `surfaceRaised` | the caret in the accent |
| Field in error | `dangerSoft` | the red line under the box |
| Warning inside a flow | `primarySoft` | the alert icon (`Notice`) |
| Reminder on Home | `surface`, as a card | the icon in the accent, a chevron (`BackupCard`) |
| Alarm, error box | `dangerSoft` | the alert icon (`Notice tone="danger"`, `ErrorBox`) |
| Chosen option | `primarySoft` | a check |
| Row whose detail stands beside its list | `surfaceVariant` | the badge's disc in the orange under a black arrow, the selected state |
| Checkbox | `surfaceRaised`, the accent when on | a check (`CheckBox`) |

The soft fills are 0.24 strong in dark, which `softPairs.test.ts` holds by contrast: 1.38:1 and 1.32:1
off the ground, 1.49:1 and 1.41:1 when laid on a card, clear of a neutral card beside them, and body
text at 11:1 or more on all of them. White masks a tint more than black does, so in light the warning
fill is 0.28 strong and the floor is 1.25:1 off a card. Those are figures of arithmetic over the
theme's own colours, not a reading off a panel. Red text on the danger fill is 5.2:1 on a page and 4.6:1 on a sheet and falls to
about 4:1 on a card, so an error box sits outside a card.

The row beside its detail does not take the chosen option's fill, since a row holds figures in colour. On
`primarySoft` over a card the red of a failed amount falls to 3.81:1 in dark and the green of a received one
to 3.90:1 in light. `surfaceVariant` keeps every ink of the row and is faint in light, so the disc is what
shows there. The disc stays orange in dollar mode, as every chosen option does.

A secondary button is `surfaceRaised` everywhere, the one fill that holds on a card. A card inside a
sheet or inside a card takes `surfaceVariant`, as `surface` stands only 1.11:1 off a sheet and not at
all off a card. It stays the step below `surfaceRaised`, so a secondary button still holds inside it.
A chip or a status pill on a card takes `surfaceRaised` as well, and a chip on the page, a sheet or a
panel keeps `surfaceVariant`.

## Glass (Liquid Glass)

Glass surfaces (controls in future; the PIN keys are a solid fill, since the material's light rim would stand in a grid of twelve on every open) use the **native iOS 26 Liquid Glass**
material through [`@callstack/liquid-glass`](https://github.com/callstack/liquid-glass)
(`LiquidGlassView`, Fabric and TurboModules, which suits the New Architecture). It is the **same
material** as the native back button, with real blur and refraction of the content behind.

- **iOS 26 and up** uses `LiquidGlassView` (`effect="regular"`, `interactive`). Nothing in src uses
  it today; a view that does sets `colorScheme` to the theme in front (`useTheme().name`), never a
  fixed scheme.
- **Android and iOS below 26** report `isLiquidGlassSupported` as `false`, and fall back to a fill
  with no line around it: `colors.glass` where there is content behind it, and `colors.surface`
  where it would sit on the plain ground, over which `colors.glass` nearly vanishes. Each palette has
  its own `glass`. The fallback is mandatory, so no surface is ever left without a background.
- The effect is only visible when there is **content behind** to blur. Over pure black it reads
  almost the same as the approximation, which is why the PIN screen changes little while cards over
  content gain the glass.
- It can only be validated on an **iOS 26 device or simulator**, so do not claim it "works" outside
  of that.

For an example, components needing glass wrap their content in `LiquidGlassView` and keep the
fallback path. See `screens/PinScreen.tsx` (`PinKey`).

**Cards are solid.** `GlassCard` is `colors.surface` on every platform, iOS 26 included, since the
material refracts nearby coloured content into the top of a card, and two card fills on a screen
would be all that told them apart.

## Loading (skeleton)

**The project's convention is a skeleton, never a "Loading" label.** While something loads, show
placeholders shaped like the real content rather than a word.

- The component is `components/Skeleton.tsx`, a `skeleton` block that pulses (opacity, through
  reanimated). Its props are `width`, `height`, `borderRadius` and `style`.
- Build the skeletons with the **same structure and height** as the ready state, so the layout does
  not jump when the data arrives. Home while loading is the balance bar, the button pills and asset
  rows with a circle and bars; History is rows shaped like transactions.
- A screen that can end in several answers waits in the shape of the most common one. The check of a receipt
  takes a payment received, with the note's three lines and the button in its place, and a row for the wallet
  once it is named. No name is drawn before the answer is.
- The camera's line is the one word on a load: while Scan checks a code it says so under the square,
  since the screen has no content whose shape a skeleton could take.
- It is reusable, so any new screen with a loading state uses `Skeleton`. Do not reach for an
  `ActivityIndicator` or a "loading" string. An action under way is not a load: a menu row that is
  working draws the button's `Spinner` where its chevron was, as a button does on its label.
- **A label that names a figure is part of its skeleton.** Home's "Available Balance" is true only of a
  figure that values every holding, which is not known until the read lands, so the label is a bar of
  the skeleton until then, and a failed connect, which has no figure, draws no label.
- **A pull is an action, not a load.** `hooks/usePullRefresh.tsx` gives the native spinner, the
  gesture's own answer, while the content stays on screen. It closes at `SYNC_WAIT_MS`, and a pull
  never brings a skeleton. The one exception is Home's failed first load: no figure is on screen to
  keep, so its pull reads again from the skeleton, as Try again does.
- **A read that failed is not an empty list.** The skeleton gives way to the error and a Try again
  button (`common.retry`), and the empty state is drawn only from a read that answered with nothing
  on a connection that synced.
  "No transactions yet" drawn after a failed read states something false about the wallet.
  A screen that stays mounted, such as a tab, starts a new read on every focus and on every Try
  again, and only the last read started may land, so a read that never answers cannot hold the
  skeleton or swallow the refocus. A list the screen edits itself, such as Contacts, gives way to
  the error when a read after a save or a removal fails, because the list still on screen would be
  the one from before the change.
- **After an action on money, the figure comes from a new read.** The pending funds card reads the
  deposits again after every claim run, whether it passed or failed, because a run that fails
  halfway leaves the old total counting what was already claimed. When that read fails too, the
  figure is hidden, the card says it could not check what is left to claim, and its button becomes
  Try again, which reads and claims nothing. A read after a claim run or a Try again that has not
  answered within `SYNC_WAIT_MS` counts as failed, so the spinner never outlives it; an answer after
  that is kept only while no newer read has started. The next read that answers, Try again or Home's own
  refresh, brings the figure back and clears the line. A refresh that fails leaves the card the same
  way, since the deposits may have been claimed meanwhile: a card that was up stays, with its figure
  hidden behind that line, and a card that was not up is never drawn, because nothing then says
  there are funds to claim. A deposit whose claim failed for a reason other than its fee or its size
  has a Try again of its own, which reads, claims each such deposit under the automatic ceiling and
  draws the read after, saying nothing of the claim's answer. The card never offers to send a deposit
  back; it offers only the retry of a return the network refused.
- **A quote that moved is drawn again, never signed.** The card reads the deposits again before it
  signs and signs only a deposit whose quote is the one on screen. Any other is left unsigned and
  drawn with the newest quote the card has read, or at its plain amount when its quote went away, so
  the next tap accepts what is then on screen. The card adds no line about the change; a screen
  reader is told the fee line as drawn, unless the balance is hidden.

## Motion

When the phone asks to reduce motion, every movement goes and fades stay: a translate, scale,
rotate, spring, slide or animated width becomes a fade or does not happen, and an opacity change may
keep its timing. Each component that moves something reads `useReduceMotion` once
(`hooks/useReduceMotion.ts`) and gates its movement with it, or passes a duration through
`motionFor`; one that only fades, such as the skeleton or the copy hint on Voltz address, needs
neither. The setting gates the values and never the keys: an animated style keeps its transform and its
opacity and closes them, because the answer arrives after the first render and Android keeps a view where
the native driver last put it. In React Native's `Animated` that is an output range that starts where it
ends, or a `setValue`; a number in the value's place is ignored there, and holds only in a Reanimated style. A sheet fades in instead of sliding, a button press only dims, the banners and the received
overlay only fade, a dragged asset row keeps its size while the rows it passes jump to their slots,
the splash stands at rest, and a wrong PIN or recovery phrase order clears without a shake, its
error line being the feedback. A spinner keeps turning, since it says work is under way. An
enlarged code fades in where it is drawn rather than flying out of the small one, Convert's arrow
stays put when the sides swap, the edit controls of the wallets list and Explorers appear in
place rather than sliding the rows over, the rings on the Android tag sheet stand still, and the
re-entry that answers a pull is a plain fade.

A pull answers on top of the spinner, which on Android floats over a screen that may not change.
When a Synced was heard and the read after it landed, the page re-enters: `Reenter` fades the parts
back in with a small rise, staggered, 200 ms in all, the hero, then the rows, then the price band on Home,
and the rows on History, whose card fills stay. It is Reenter's `entering`, so the key mounts the part
again, and what has to outlive a beat lives above it. A beat with a finger on the page, or with the
page dragged or gliding, is dropped, and a figure the read changed goes through `CrossFade` and a
line new since the pull through `FadeInLine` either way. A tap on hide or on the unit never fades,
and ends a fade under way, so a figure never stays over the dots. The read that counts is the one
that lands: the Synced also reaches the screen's event listener, whose read can overtake the pull's, so a replaced read hands the pull on to the read that
replaced it, and the beat waits for that one. If it fails, or none has answered within `SYNC_WAIT_MS`,
nothing moves, and a pull that heard nothing shows the mark that says the screen is not updated.
A pull that landed also says `home.updatedNow` to a screen reader, finger or not, since the page
moving reaches only the eye. Nothing draws that string, and no read but a pull says it.

Home keeps itself current with no pull (`useLiveFigures`). A read nobody asked for draws no skeleton,
crosses a changed figure over, and re-enters the page only when the wallet's holdings moved, since a
rate moves the total on every read and a page that rose for each would never sit still.
`animateTo` in `components/animateTo.ts` is the
plain transition every one of these uses.

Reanimated applies the setting by itself, as read once at launch: an animation created without its
own `reduceMotion` option ends on its first frame. So every animation of the splash, the received
overlay and the asset list passes `reduceMotion: ReduceMotion.Never`, which keeps a fade on its
timing, and `useReduceMotion` alone holds movement at rest. The wallet list and the skeleton pass no
option and stay under Reanimated's rule: with the setting on at launch, the wallet list's edit slide
and drag springs end on their first frame, and the skeleton stands still at its starting opacity
of 0.5 rather than pulsing, since a reversing repeat that would end where it began never starts. A view also keeps the keys of its first animated style, which renders before the setting
answers, and a later style only overwrites the keys it sets, so a style sets the same keys either
way: reduced, the asset list's lifted row reads `[{ scale: 1 }]` rather than going missing. The
wallet list's lifted card sets no transform when reduced, so it keeps the scale it last had.
`__tests__/support/reanimatedModel.ts` keeps both behaviours for the suites that test them. React
Native's own `Animated` does neither.

## Patterns (how pieces compose)

Tokens say what a thing looks like; patterns say which thing to use. Most examples come from the
receive screen.

**Choosing among options.**

| The choice | The control |
|------------|-------------|
| A mode with 2 to 3 short names (Bitcoin / Stablecoins) | `SegmentedControl`, one word per segment. Four crowds the track and a slash label ("USDT/USDC") reads as two things |
| An asset among several that each carry a mark (the stablecoins: USDB, DePix, USDT, USDC) | The "Asset" picker row, the same one the Bitcoin side uses, since the list grows with the wallet. Tiles take a third of the screen, and coin segments stop fitting at four. `SegmentedControl` still takes an `icon` per option for a short, fixed choice |
| 5 or more, or a list that grows (networks, assets) | A picker row (`receiveStyles.pickerRow`) that opens `AssetPickerSheet`, with the mark on the row and in the list. Search only when the list is long enough to need it; a list without search passes `searchable={false}` |

The price chart's period picker is the one `SegmentedControl` with six segments. The periods are one
scale read in order, from a day to all of it, with labels of two or three characters, and a picker row
would hide behind a tap the choice the chart exists for. Polish and Hebrew abbreviate their longest
labels to fit about 44pt each (see [price-chart.md](price-chart.md)).

Two segmented controls may stack when the second one refines the first (what, then how). Never put
unrelated axes in one control, as "Spark / Bitcoin / Lightning / USDT/USDC" would mix rails with an
asset.

**One order for every list.** Bitcoin first, then the dollars (USDB, USDT, USDC), then the real
(DePix), then any other token in the order it arrived, held or not. `byAssetOrder` in `tokens.ts` is
the single source, so the Home, Convert, Send and the Receive lists cannot drift apart. The dollar
wallet is the one deliberate exception on the Home: the same order, with Bitcoin moved to the end.

**A choice of one is not drawn.** USDB and DePix exist only on Spark, so they have no network row, and
a list with one entry never opens.

**How money arrives is not the first question.** Bitcoin on the receive screen opens on Lightning with
no rail selector. The Bitcoin and Spark addresses sit behind a quiet "More options" line under the
code, which stays on screen while the code loads or fails, because those addresses are the way out
when Lightning has no answer. The sheet offers Lightning back once another rail is showing. Spark is
also the rail for a token with no peg, which is why the asset row appears only there.

**The keypad opens on a tap, never by itself.** Where a code needs an amount first (a cross-chain
receive), the QR card's place holds a muted line saying so ("Enter the amount to generate the payment
address.") and the amount link above it opens the keypad. Opening it on arrival would cover the
choice the user came to make.

**Order on a receive screen.** What arrives, then the amount, then the code, then the other rails.
What arrives and the amount are one group, and the code with its buttons another, 32 apart with 8
inside each, on Receive and on Voltz address alike. An offer that is not about this payment, as
the payment alerts, is a quiet line that opens a sheet, never a card with a filled button.
The QR card is the same on every rail: the code and the address, nothing else, with Copy and Share as
two secondary buttons right under it, off until a code is on screen. The cross-chain panel copies two
values, so each keeps its own "tap to copy" and the header shares. Figures go
below it as label and value rows in an inset `Card` with `Row divider`, the way the cross-chain send
review lays them out: the label muted on the left, the value tabular on the right, a copy icon beside a
value that copies. Warnings follow in their box, and a provider note closes as a muted centred caption.

**A chip is its own piece, not a small secondary button.** Paste, Scan and Contacts on Send, and
Paste, Enter and Gallery on Scan, are chips: an icon beside a line in the `label` role (14), on
`surfaceVariant`, three to a row. Send's fourth chip, NFC, shown only on a device that has it, sits on
a row of its own under the three, since a fourth flex chip leaves each label
about 72pt on a 360pt phone. A third of a 360pt phone leaves the longer translations no room at
the button's body size, so a chip keeps the label role, and Send's shrink it to fit on one line. A
secondary button (Copy, Share) is one action at half or full width, on `surfaceRaised`, with the
body label (16). The two do not share a row, so their sizes are never read side by side.

**A provider on Buy is an `OnRampCard`.** The method's icon at 22 in the text colour, the provider's
name (`bodyBold`) over how it is paid and where (`caption`, muted), a chevron, and under them the line
that says the purchase and its support are the provider's (`caption`, muted). The whole card is one
target announced as a link, 8 between the head and the line, 12 between the head's pieces and 12
between two cards. The card being opened draws raised and the others are disabled until it opens.

**Words leave the tree under capture.** iOS can report a recording or a mirrored screen but not stop
it, so `useScreenCapture` takes the grid, the passphrase, the check's options and the restore fields
off the tree, and `CaptureNotice` says why. Hiding by opacity would still record them. Android can stop
it, so there the whole screen is wrapped in `SecretScreen` and the words are drawn at once.

**One grid for the recovery phrase.** The backup and recovery phrase screens draw the words through
`SeedWordGrid`, so a person checking one sheet of paper against both sees the same cells. It draws
three columns from about 380pt of the screen's own width times the growth of body text and two below that, the number takes
a floor that grows with the type and a gap before the word, and the word stays on one line, shrinking
to its cell rather than wrapping. A seed word is never cut. The grid draws only as many columns as
still hold "mushroom", the widest English BIP39 word, at 0.6 of its size, which is one column at the
largest text sizes; in that one column on a 320pt phone the word shrinks further instead. The count
comes from the grid's own laid out width, so a caller that insets the grid still gets columns its
words fit.

**A section title and an add row are components.** `SectionLabel` is the muted title over a card of
rows (History's days, Home's assets, the asset screen's activity, a review's sections), and starts on
the card's edge, as a field's label does. `AddRow` is the plus mark and label that adds one more under
a list (Home's assets, the wallets). Each owns only its inside; the screen passes the space around it
(`marginBottom: rhythm.sectionLabelToList` under a label, `marginTop: space.xs` above an add row), as
for every primitive. On Home the header row (the label, Convert and Done) and Add asset sit flush with
the card's edges on the 24pt gutter, so Home takes `AddRow`'s `space.xs` inset off through its style
and gives the controls across from the label none.

**Home's price band joins the tab bar.** The bitcoin price (`PriceStrip`) is a full-width band fixed
under Home's scroll and right on top of the tab bar, in the bar's own fill (`colors.surface`), with
no radius, margin, line or shadow between them, so band and bar read as one block; the bar's Android
elevation and the library's hairline along its top (`noTopEdge`) are off for that reason. Its inner
padding across is the page gutter (`space.xl`), so its text lines up with the content above. Its
left column is the name, "Bitcoin" in `subheadingBold` and the default tone, over the rate of one,
"1 BTC = <price>" in `body`, muted (a `Figure`), so the band reads in two levels, strong on top and
muted under it; its right column, at the row's end, is the change in `subheadingBold` and the
default tone, as the name, with its sign saying the direction, over its period, "24h" in `caption`,
muted. The asset screen's price card keeps the success and danger tones; the band is one quiet
block. The period is the window the change was measured on, the last 24 hours rolling, so it never
says "today". Each column is two lines on the same two leadings, so the change pairs with the name
and the period with the price, and below the width that fits both the right column goes under the
left, as in every `FigureRow`, on one line that holds the change with its period muted beside it in
one paragraph, or the out of date word, each shrinking on that line rather than wrapping, so at the
largest iOS size the band is three lines tall and not four. It never shows the balance, which Home
states at the top. Its height is fixed for the text size (`priceStripHeight`) whatever the read
does, with a skeleton of the same two columns before the first answer, a bar for each text, the
empty band when there is no price, nothing on the right when no change is known, and, once the price
is stale, the word `home.priceNotCurrent` ("out of date") muted across from the name in place of the
change, since the price line is muted either way; so neither the content above nor the block's edge
moves. The whole band is one target at the touch floor or above, says one line to a screen reader
and opens the bitcoin asset screen; a press lights it as a row, since shrinking it would pull it off
the bar. Home's content ends above it and never passes behind it, and no other screen has it.

**A failure is an `ErrorBox` above the action**, never a red caption and never under the button, and
a line about a field's value stays the field's `error`. On a centred screen the box and its buttons
go in `CenterStack` (from `Screen.tsx`), which holds them across the screen, as the centred layout
otherwise sizes each to its own content. A list edited in place says a failed change under its
card, as Home's assets do for a hide, so the rows stay under the finger that edits them.

**A note above a review's confirm is `ReviewNote`**, a muted caption with `space.md` below it and no
fill, such as a quote that moved or the step a send is on; it takes no style, and a failure stays an
`ErrorBox`.

**A list in a card is one card.** Its rows carry the lines between them, and the first and last carry
its corners when the rows are list items, as History and Contacts do. The padding sits on the rows, so
a highlight reaches the card's edges.

**Warnings are a box, never red text.** Red is an error in this app. A warning is a `Notice`, a card
in `primarySoftSurface` with the alert icon ahead of the text in the default colour, as on the
recovery phrase and the domain screen. The one exception is an alarm, where no later warning is left
to escalate to: a critical update, the domain notice from the year's last day on, and a recovered
purchase that needs a person. That card takes `dangerSoftSurface` and its title the danger colour
beside the icon, since a white title reads as ordinary news. Its buttons sit below the box, never
inside it, so an action does not read as part of the alarm.

**A reminder on Home is a neutral row; a warning inside a flow stays a `Notice`.** Home is opened
every day, and a soft warning fill there for as long as a task stays undone reads as an alarm that
never clears, which wears the fill out for the flows that need it. So the recovery phrase reminder
(`BackupCard`) is one row on the card's fill and radius (`Card`), with the accent only on its icon
(the key, from `useAccent`), the title in `body` and the default tone, and a muted chevron at the end.
The whole row is one target above the touch floor, and the reason it gives is its accessibility hint
(`Touch`'s `hint`), which a screen reader reads after the title. The recovery phrase and domain
screens keep their `Notice`, since there the warning is about the step in front of the person.

**One text field.** Every input is `Field`, and `Field` is the only thing that draws a `TextInput`.
Beyond the one-line box it takes `multiline` (a top-aligned box of a fixed `touch.multiline`, fixed
because iOS caches the native contentSize of a multiline input), `leading` and `trailing` inside the
box, `progress` for a read the typed value started, `invalid` for a fill with no line under the box,
and a `ref`. At rest the placeholder or the label says what the field is for, so a field with neither
is a mistake, and a field with no label passes `accessibilityLabel`.

**One search.** A list's search is `SearchField`, built on `Field`, with the same box, keyboard and
clear on every list. It takes no style: on a screen it keeps the gutter while the rows reach the
edges, and in a sheet it passes `inSheet` and leaves the space to the sheet. It stays up while a list
loads, and a search that finds nothing says so with `EmptyState`.

**One switch.** On and off is `Toggle`, on the platform `Switch`, at the middle of its row, with a white thumb (`toggleThumb`)
in both states and the track in the wallet's accent, or `surfaceRaised` when off. It takes the accent
itself, so a screen passes only the value and the handler.

**A filled button that cannot act yet is absent, not faded.** `GradientButton` draws a disabled
primary button at `alpha.concealed` (zero), out of touch, focus and screen readers, and keeps its
box, so the screen does not move when it turns on. Loading keeps it in sight at full strength with
its spinner. The secondary variant still dims, because it sits beside a filled button rather than
ending the screen. One that has nothing to do passes `concealed` and is absent the same way, as Tap
a card is on the charge screen while a card holds the code, so Cancel stays where it was. The kept
box gives way only while the keyboard is up, where it would be an empty band over the content right
above the keyboard: a footer wraps such a button in `FooterAction` (from `Screen.tsx`) with the same
condition that conceals it, as Add asset does. Import has no button at all until the last word is
in, since its long grid would stop short of the screen above the kept box.

**A question before an action is `ConfirmSheet`**, never the system's dialog, which is the one light
thing in a black app and follows the phone's theme rather than the app's. What an action could not
do is an `ErrorBox` on the screen, not a dialog. A sheet opened from a sheet would be a modal over a
modal, and one opened just after a sheet closes is refused on iOS while the first is still leaving,
so a sheet that has to ask does it in its own panel with `ConfirmBody`, as Voltz address, a
contact and the wallet picker do. Such a question stands where the button that raised it was, with
nothing sliding in, so it ignores its confirm for 500 ms from when it appears, as any question does
after it changes. The second tap of a double tap never answers it, and its way out is never held. A
button that comes up where another stood waits the same way, through `useSwapGuard`, which goes by when the
touch starts, since a press fires as the finger lifts. Save and the charge screen's steps do. A question closes before it acts, so a refusal that comes back afterwards lands in an `ErrorBox`, never
in another sheet. A sheet's choice that opens a system picker or the camera waits for `Sheet`'s
`onDismiss`, since iOS refuses the present while the sheet is still leaving, as Edit wallet's photo
sheet does.

**An action that can cost what cannot come back is `variant="danger"`**, the red on its soft fill,
and that is its one look: erasing a wallet, deleting a wallet's data at Voltz, removing a contact, and
the confirm of any of them. The accent says go, so it is never the colour of losing something, and
the way out beside it is the plain secondary button. No gradient says this and no link does. A menu
row that opens the screen where the action lives is still a row.

**A sheet's way out says what kind it is.** A secondary button cancels something with a consequence
(a conversion, an erase, a cancelled purchase); a muted link puts off something that costs nothing to
leave (saving a contact, the payment alerts).

**An error is a box or a line, by what it is about.** An action or a read that failed is an `ErrorBox`
above the action or in place of what did not arrive, and a problem with what was typed is the line
under its field, which `Field` draws. What a lookup answered about a typed value is such a problem,
so Add asset says a token it refused under the identifier, where the largest text keeps it in view,
and only a failed add over the button. Both say the error to a screen reader through `useAnnounced`,
because `accessibilityRole="alert"` alone is silent on React Native 0.86 (TalkBack measured on
Android 16, and iOS maps the role to no trait), and any other error line calls the hook as well. One
message is drawn in one of them, never both, or it is announced twice.

**A button's accessibility label replaces its text.** A screen reader reads the label and nothing
inside, so a row that shows a choice carries the choice in its label ("Tron, Choose the network"),
and a visual-only confirmation such as the copy check is announced with
`AccessibilityInfo.announceForAccessibility`.

**Marks, not letters.** Assets and networks show their official mark, bundled as SVG: Bitcoin, USDB and
DePix in `assets/asset-icons`, keyed by identifier in `AssetIcon`, and USDT, USDC, Spark and every network
the provider serves in `stableLogos.ts`. The letter badge is the
fallback for something the app has never seen, not a state the screen is designed around, and a test
fails when a served network has no mark. The same slug never reaches the screen as text either;
`chainDisplayName` turns `bsc` into "BNB Chain" wherever a network is named.

**A wallet's photo is drawn by `WalletAvatar` alone**, at every size and in every place that shows
the wallet. Beside the photo the wallet keeps its crop (`imageCrop` in `walletMeta.ts`), the square
of the source the adjust step framed, given as fractions of the source's width and height and square
in its pixels (`photoCrop.ts`), so it holds at any size. A photo without one, as every photo saved
before crops is, or with one `readCrop` refuses (not numbers, outside 0 to 1, empty, past the edge),
is drawn centred and covering the disc. Removing or replacing the photo drops its crop.

**A sheet closes by dragging its grabber down**, past 80pt or with a quick flick, and follows the
finger unless the phone asks to reduce motion; a sheet its screen keeps open, as Convert's review is
kept while a conversion runs, goes back in place. The amount sheet alone also has a close button. **A
sheet stops at 90% of the window.** `Sheet` caps every panel there unless the caller passes a
lower cap, so the backdrop above it always shows and always closes it. The amount sheet alone rises to
the top inset, where a short window needs it, since it has a close button. While the keyboard is up in a
sheet with a field, the default cap is the whole room above the keyboard instead, since 90% of that
room takes a line from the field or a button that would otherwise fit. Content past the cap scrolls
inside the sheet (see Large text). **The scrim fills the window
behind the panel**, so what shows past its round corners, at its sides or under a panel being dragged is
dimmed. A tap above the panel or at its sides closes it, and a screen reader finds only the strip above.
In a sheet with a field the panel's colour goes on under the keyboard, whose top corners are round on iOS.
**It stops at 600 wide**, centred over the bottom edge, with what it holds 500 wide. In a
narrower window with a side inset its fill runs under the inset and only its content clears it. On
Android, back with the keyboard
up hides the keyboard and keeps the sheet with what was typed in it; the next back closes it. The
amount sheet is a `Sheet` too: what sits above its keypad scrolls, the key rows shrink towards the
44pt floor so Confirm stays on a 667pt screen, an amount error stands beside Confirm outside the
scroll, and the keypad steps aside while the keyboard is up for the note.

Where `useSideBySide` answers false, the amount sheet shares its height another way. The title and the
typed figure are pinned over the scroll and the rest scrolls under them, the charge or receive choice
included. The scroll's indicator flashes once the sheet is up, since the cut can fall where nothing
shows that there is more. The keys stay at their floor, the figure keeps one box for any amount, and an
error takes Confirm's place until the amount changes, scrolling inside it when it is taller, so no key
moves while an amount is typed. A window too short for both lets the title scroll and keeps the figure,
and the keyboard for the note takes both into the scroll until it goes or an error comes.

A window that cannot hold all the amount sheet says gives it another form, the first of these that fits
(`useAmountLayout`). **Close** keeps the column and closes its gaps. **Two halves** stands the keys and
Confirm at the end and the rest at the start, from 432 wide between the insets. **Least** leaves everything
but the figure to the scroll, the title too where the scroll would go under 44. **Narrow** stands the figure
beside the keys again where no column holds it over them, as in half of a phone's screen: two even halves from
344 wide, 16 from each side and 16 apart, the panel up to the top inset and the keys on Confirm. Its rows are
drawn down to 40 high and pressed at 44. A refusal longer than its place there is drawn smaller
until it is whole, down to 11 points, and only then scrolls (`useRefusalSize`). It shrinks by size, as a
`wholeWords` label does, and has its size back in any other window and once its place has grown. **Last**,
for what is left down to 220 by 220, holds the figure and one line under it, and everything else scrolls:
the keys at 44, Confirm, the unit switch, the limits, what is available, the note, and the title with the
close mark at the end. The line says what the amount is worth or why it is refused, on one line that
shrinks, and keeps its height when it says nothing. Confirm is never held there, so it is in sight only with
the figure over it. The sheet keeps its own form only in a window that holds it. In each of the others the
figure stands over the scroll, the keys keep one height, and outside Last a refusal takes Confirm's place,
as at large text. The window, its insets, the text size and the lines the sheet may ever say decide, never
what is typed or has landed. A caller names in `mayCome` the ones it is still reading, and their places are
held empty. The views are the same in every form, so a window that turns keeps the note, its focus and its
keyboard.

The app has two keypads on purpose, one for the PIN and one for an amount. The PIN's keys are round
(`PadKey`, drawn by `PinScreen` alone) and keep one size and place for as long as the window does, since it
is a gate with nothing else on it and the keys stay under the thumb from one digit to the next. An amount is
typed on `AmountKeypad` everywhere, in the amount sheet and on the charge screen, since it shares the screen
with what is being paid. It has three keys to a row across the width it is given, with the button radius on
`surfaceVariant`, 8 apart. Its rows are 56 high and give up height together on a short window, down to the
44pt floor, and `atFloor` starts them there. `rowHeight` gives them one height that nothing takes from, for a
screen that works its own heights out. It takes no style, so no screen gives it a width or a look of its
own. Disabled, it takes no touch and dims to `alpha.inert`.

On the charge screen the unit switch, the keys and the button stand together at the bottom, the switch 16 over
the keys as in the sheet, and the figure is centred in the height they leave. No key moves while an amount is
typed, whatever the screen has to say. The line under the figure keeps its height when it is empty, and says
one sentence on one line, which shrinks as a figure does. The sentences written for it fit 312 at the default
size, the content width of a 360 window, in every language, so they are read at their own size. Below
`useSideBySide`'s width the keys are at their floor and a sentence wraps. The figure, its line and the switch
then scroll over the keys where they do not fit together, the figure first, so it is whole on every window.

A wide window, and one that column does not fit, give charge mode another form, from the amount to the receipt
(`useChargeLayout`). **Two columns** stand in the window that takes a list beside its detail, by the same
`panes()`: what the merchant reads and presses in 360 at the start, and one card for the counter in up to 500 at
the end. **Two halves**, from 432 wide between the insets, splits the same two roles in a window lying down that
is too low for the column: the keys and Charge at the end, then the code, the word Paid, the
receipt. **Least**, narrower than that, holds the figure over a scroll with the keys at 44, and the code whole
at the top of that scroll. A sentence told under the figure at the largest text sizes comes down in size
there as the sheet's refusal does, since that scroll can be 44 high. The receipt keeps the column there.
**Two narrow halves** stand where Least is too tall, as in half a phone's screen, from 344 wide between the
insets and 264 high between the bars. **The last** stands where nothing else does, down to the 220 by 220
that Android gives at the least.
As in the amount sheet, the window, its insets and the text size decide and nothing typed or read does. The
sale itself is drawn and never kept by a form, so a window that turns finds it where it was.

- The narrow halves are the two halves with 16 at the sides and between them, and 8 over the keys, over Charge and
  under it. The keys and the figure share the width evenly, never under 148 each, and a row of keys is drawn down
  to 40 with its target at 44 (`AmountKeypad`). The title and Exit take two rows, which scroll before a refusal of
  three lines does. A sentence there shrinks to the lines in sight, so it is read with no scroll. The code keeps
  its 212 with the white, so the figure and the step's buttons have what is left, 100 in 360. A button there has 8
  at its sides, and its label stays on one line. Charge brings the code's place up as it is pressed, since the code
  takes more than its half. The receipt keeps the column.
- The last holds the figure and one line under it, which says the conversion or what is wrong on one line that
  shrinks, its height held when it is empty. All the rest scrolls, in one order: the keys at 44, Charge, the unit
  switch, the title and Exit. On the code step it is the code first, then its words, its buttons and the header.
  Charge is never held there, so it is never in sight without the figure over it. No digit and no refusal scrolls
  it, or the keys would move under the finger (`ChargeColumn`).
- Paid is one column in the last three (`paidLayout`). The figure is held over one row, the mark at 40 beside the
  word, which stays on one line and shrinks. With 356 between the bars all of it is in sight, the header over it
  and Print, Send and New charge at the bottom, 8 apart. Lower than that New charge is held and the rest scrolls,
  what is told of the paper first and the header last, and New charge joins the scroll where it would leave it
  under 44. The screen's own column has this Paid too where the largest text sizes put its word on three lines, in
  a window under 250 wide, since its scroll opens at the mark and the figure would be under the fold.
- The figure is out of the scroll in all of them. In two columns it stands at one point in every step, the
  amount's included, and in two halves in every step after the amount.
- Two columns are as tall as the window leaves, 24 under the header and over the bottom inset, up to 600 and
  centred past that. What a later step says starts where the unit switch was and its last button ends where Charge
  did. The keys give up height first, then the switch joins what scrolls, then the figure shrinks to 48 at the
  least. A window where that is not enough stands in halves.
- The counter's card is one box in every step, with one thing in it: the wordmark, the code's place while it is
  made, the code, that it expired, Paid, the receipt. The wordmark is the brand orange in dollar mode too, and a
  screen reader is not told of it.
- The last button of a step is always in sight. The ones over it join what scrolls where they would leave the
  words under 44, and the header follows them, last. An expired code has its main action over Cancel, so where
  one of the two has to scroll they trade places and it is Cancel.
- A filled half ends 12 over the bottom inset and never under 12 from the top of the glass, and a word in it
  stands in its middle.
- What is told of the paper is over the buttons in two columns and in Paid's box in two halves, whose buttons
  leave it no room. What scrolls there rests at its end so the telling is whole, or at the first line of it where
  that alone is taller.
- The code is as large as its side allows, with four of its own modules of white from the spacing scale
  (`codeIn`, 32 in two columns, and 16 over the scroll of a small window, where it is 180), and nothing covers
  it. In two columns it is 320 or more on the windows drawn, larger than an enlarged one, so a tap on it does
  nothing.
- The start side comes first in the tree, so a screen reader is through with the merchant's first.
- The same side holds the switch or the keys and then a step's buttons, so each side takes for itself a touch in
  the half second after a step or a form changes (`useSwapGuard`), and a turn arms no more than that.

On the PIN screen the error line and the rows under the keypad are held whether they show or not, and over
the keys an error longer than its two lines scrolls inside them, so a reject never moves a key from under
the finger. A save that was refused starts the keypad over and gives its reasons whole.
The window, its insets, the text size and the title alone decide how it stands (`usePinLayout`). Where 72pt
keys do not fit in one column, a window at least 512 wide between its insets puts them beside what is asked,
centred in the height, and any other keeps the column. The keys then go down to 44pt high, 72 wide and round,
before the gaps close, and last the biometric key and the way out go under the fold. Nothing scrolls while
everything fits, so a thumb that slides on a key still presses it.

**A footer follows its content in a tall and wide window.** From 600 wide and 900 high, `Screen` stands the
footer under what it acts on, `rhythm.groupToAction` apart, since at the bottom of a tablet it would be a
hand's width away. It does so only where the body scrolls, so content past the window gives the height back
and the footer stays on screen. Everywhere else it is at the bottom, under the thumb.

**The menu is 85% of the window up to 320.** The inset of the side it opens from is added to that, so its
fill covers the strip and its rows start after it. Its rows regroup as on the phone
whose window it would be 85% of, and not by the tablet around it. It slides in every window: it lists settings,
and each opens a screen or a sheet that covers the menu, so one that stayed open would only take room.

**A name the person must compare is drawn whole and large.** A site's sign-in (Figma: Components,
"Sign in v2") opens on `SignInBadge`, a key on the soft accent at SuccessMark's size, then the site's
domain in `title`, wrapping and never cut, with the site as the subject of the muted line under it
("wants you to sign in") and the check to compare it with the browser's address bar. One card of
`SignInRow`s says what the site does not get (no email or password, no sight of the balance) and,
only when there are several wallets, which one signs; an `xn--` domain adds a `Notice` under it. The
action alone is in the footer. Once the call is out, the badge turns to the alert on the soft danger for
an answer that is not a sign-in, the success replaces it with `SuccessMark`, and Done is the one way out.

## Voice and tone

The copy is part of the design system, and it holds to the same standard in every locale. Examples
below are the en-US strings.

- **Direct and professional.** No colloquialisms or slang. Instructions are in the imperative ("Send
  only USDT on the Base network."), labels are nouns ("Exact amount to send").
- **A warning says what to do, then what happens otherwise.** One sentence each, in that order, as in
  "Send only USDT on the Base network. Funds sent as another asset or on another network may be
  permanently lost."
- **Say only what the system verified.** What depends on a third party is conditional ("may be
  lost"), an estimate carries "≈", and an exact figure shows every place it has, down to the
  received overlay, which counts up to the payment's own precision rather than to cents. **A
  conversion's row is the one exception.** Its token figures sit at two places, cut and never rounded
  up, so a row cannot read as more than arrived, and a figure under a hundredth keeps its digits rather
  than read as zero. The row is titled by the side it landed on ("Conversion to USDB"), never by the
  pair, and draws what left under the figure ("from 31 473 sats", or "from ≈ 31 473 sats" when that is
  only the quote the app kept). The detail stays exact.
- **Name the provider when it does the work**, and say plainly that Voltz does not intermediate or
  charge, as in "Converted and delivered by Flashnet. Voltz does not act as an intermediary or charge
  for this service."
- **Custody and brokerage words stay out** in every language: bank, deposit and withdraw as
  financial acts, trade, broker (see `AGENTS.md`). The app says "payment address", never "deposit
  address". The same goes for where the money comes from, "another wallet or platform" and never
  "exchange".
- **Brand names are not translated** (Tether USD, USD Coin, Flashnet, network names).
- **Complete sentences, without a long dash and without "Label: explanation".** A sentence is not
  split by a dash or by a colon into a label and its gloss; it is rewritten as one sentence.
