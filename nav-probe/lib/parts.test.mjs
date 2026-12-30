// The parts that read text and pixels, against the shapes Android 10, 14 and 15 print and against bars drawn here.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { flat, measure } from './measure.mjs'
import { APIS, plan } from './plan.mjs'
import { barIn, dialogsIn, flagsOf, focusIn, nodesIn, sizeIn, windowsIn } from './windows.mjs'

const screen = { width: 1080, height: 2400 }
const bar = { left: 0, top: 2274, right: 1080, bottom: 2400 }

function picture({ page, strip, button }) {
  const png = new PNG({ width: 1080, height: 2400 })
  const paint = (x0, y0, x1, y1, [r, g, b]) => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        png.data.set([r, g, b, 255], (y * 1080 + x) * 4)
      }
    }
  }
  paint(0, 0, 1080, 2400, page)
  paint(0, 2274, 1080, 2400, strip)
  if (button) {
    for (const x of [200, 520, 830]) {
      paint(x, 2320, x + 40, 2360, button)
    }
  }
  return PNG.sync.write(png)
}
const [WHITE, BLACK, GREY] = [[255, 255, 255], [0, 0, 0], [102, 102, 102]]

test('white buttons on a black strip are read, and the page above it is told apart', () => {
  const m = measure(picture({ page: WHITE, strip: BLACK, button: WHITE }), bar, screen)
  assert.deepEqual([m.barColour, m.buttonColour, m.verdict, m.contrast, m.ground], ['#000000', '#ffffff', 'readable', 21, '#ffffff'])
})
test('buttons the colour of the strip are unreadable, and so are none', () => {
  assert.equal(measure(picture({ page: WHITE, strip: BLACK, button: BLACK }), bar, screen).verdict, 'unreadable')
  assert.equal(measure(picture({ page: WHITE, strip: WHITE, button: [197, 198, 208] }), bar, screen).verdict, 'unreadable')
  assert.equal(measure(picture({ page: WHITE, strip: WHITE, button: GREY }), bar, screen).verdict, 'readable')
})
test('a rectangle shorter than a share of the height keeps the page out of the reading', () => {
  const short = { ...bar, top: 2358 }
  assert.equal(measure(picture({ page: WHITE, strip: WHITE }), short, screen).barColour, '#ffffff')
  assert.throws(() => measure(picture({ page: WHITE, strip: WHITE }), { ...bar, top: 2400 }, screen))
})
test('a photo of one colour is told', () => {
  assert.equal(flat(picture({ page: BLACK, strip: BLACK })), true)
  assert.equal(flat(picture({ page: WHITE, strip: BLACK })), false)
})

const ten = `WINDOW MANAGER WINDOWS (dumpsys window windows)
  Window #7 Window{c40920a u0 NavigationBar0}:
    mDisplayId=0 stackId=0 mSession=Session{1 2:3} mClient=android.os.BinderProxy@1
    mAttrs={(0,0)(fillxfill) sim={adjust=pan} ty=NAVIGATION_BAR fmt=TRANSLUCENT
      fl=NOT_FOCUSABLE NOT_TOUCH_MODAL SPLIT_TOUCH HARDWARE_ACCELERATED}
    Requested w=1080 h=126 mLayoutSeq=90
    Frames: containing=[0,2274][1080,2400] parent=[0,2274][1080,2400]
        content=[0,2274][1080,2400] visible=[0,2274][1080,2400]
    mFrame=[0,2274][1080,2400] last=[0,2274][1080,2400]
  Window #5 Window{e1 u0 app.usevoltz/app.usevoltz.MainActivity}:
    mAttrs={(0,0)(fillxfill) sim={adjust=resize} ty=BASE_APPLICATION
      fl=LAYOUT_IN_SCREEN SECURE LAYOUT_INSET_DECOR HARDWARE_ACCELERATED DRAWS_SYSTEM_BAR_BACKGROUNDS
      pfl=FORCE_DRAW_STATUS_BAR_BACKGROUND
      vsysui=LIGHT_STATUS_BAR LIGHT_NAVIGATION_BAR}
    Requested w=1080 h=2400 mLayoutSeq=90
    mFrame=[0,0][1080,2400] last=[0,0][1080,2400]
  mCurrentFocus=Window{e1 u0 app.usevoltz/app.usevoltz.MainActivity}
`
test('Android 10 names the bar by its window', () => {
  const windows = windowsIn(ten)
  assert.deepEqual(windows.map(w => w.title), ['NavigationBar0', 'app.usevoltz/app.usevoltz.MainActivity'])
  assert.deepEqual(barIn(windows, '', screen).rect, bar)
  assert.equal(focusIn('', ten).id, 'e1')
  const flags = flagsOf(windows[1])
  assert.deepEqual([flags.secure, flags.vsysui, flags.apr], [true, 'LIGHT_STATUS_BAR LIGHT_NAVIGATION_BAR', null])
  assert.equal(flagsOf(windows[0]).secure, false)
})
test('later versions name it by the inset, whatever the height of the window that draws it', () => {
  const windows = windowsIn(`  Window #3 Window{62 u0 Taskbar}:
    mAttrs={(0,0)(fillx600) gr=BOTTOM ty=NAVIGATION_BAR_PANEL
      fl=NOT_FOCUSABLE
      apr=LIGHT_STATUS_BARS}
    Requested w=1080 h=600 mLayoutSeq=9
    Frames: parent=[0,0][1080,2400] display=[0,0][1080,2400] frame=[0,1800][1080,2400] last=[0,1800][1080,2400] insetsChanged=false
`)
  const displays = `    InsetsSource id=2 type=statusBars frame=[0,0][1080,128] visible=true flags=
    InsetsSource id=1 type=navigationBars frame=[0,2274][1080,2400] visible=true flags= insetsRoundedCornerFrame=false
  mCurrentFocus=Window{9 u0 com.android.settings/com.android.settings.Settings}`
  assert.deepEqual(barIn(windows, displays, screen), { rect: bar, from: 'inset', visible: true, window: { title: 'Taskbar', frame: { left: 0, top: 1800, right: 1080, bottom: 2400 } } })
  assert.equal(barIn(windows, '', screen).rect, null)
  assert.equal(barIn(windows, '    InsetsSource type=ITYPE_NAVIGATION_BAR frame=[0,2337][1080,2400] visible=true', screen).rect.top, 2337)
  assert.equal(focusIn(displays, '').title, 'com.android.settings/com.android.settings.Settings')
  assert.equal(focusIn('mCurrentFocus=null', ''), null)
})
test('a dialog of the system is told by the title of its window', () => {
  const windows = windowsIn(`  Window #9 Window{1 u0 Application Not Responding: com.android.systemui}:
    mFrame=[70,900][1010,1500]
  Window #8 Window{2 u0 app.usevoltz/app.usevoltz.MainActivity}:
    mFrame=[0,0][1080,2400]
`)
  assert.deepEqual(dialogsIn(windows), ['Application Not Responding: com.android.systemui'])
})
test('the tree and the size', () => {
  const nodes = nodesIn('<hierarchy><node text="Use words &amp; more" content-desc="" package="app.usevoltz" enabled="true" bounds="[10,20][30,40]" /></hierarchy>')
  assert.deepEqual([nodes[0].texts, nodes[0].box.bottom], [['Use words & more'], 40])
  assert.equal(nodesIn('ERROR: could not get idle state.'), null)
  assert.deepEqual(sizeIn('Physical size: 1080x2400\n'), screen)
})
test('every row has a name of its own', () => {
  const names = APIS.flatMap(api => plan(api).map(r => r.name))
  assert.equal(new Set(names).size, names.length)
})
