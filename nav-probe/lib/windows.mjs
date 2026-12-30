// What `dumpsys window windows` and `dumpsys window displays` say, on Android 10 to 16.

const RECT = '\\[(-?\\d+),(-?\\d+)\\]\\[(-?\\d+),(-?\\d+)\\]'
const rectOf = m => m && { left: +m[1], top: +m[2], right: +m[3], bottom: +m[4] }

/** Every window with its id, its title and its own part of the dump, top first. */
export function windowsIn(dump) {
  const heads = [...dump.matchAll(/^ *Window #\d+ Window\{([0-9a-f]+) u\d+ ([^\n]*?)\}:?[^\n]*$/gm)]
  return heads.map((head, i) => {
    const text = dump.slice(head.index, heads[i + 1]?.index ?? dump.length)
    // Android 10 and 11 print mFrame on a line of its own, later ones frame= among the others. visibleFrame is
    // neither.
    return { id: head[1], title: head[2].replace(/ EXITING$/, ''), text, frame: rectOf(text.match(new RegExp(`(?:\\bmFrame=|[ ]frame=)${RECT}`))) }
  })
}

/** The window the keys go to, as `{id, title}`, or null. Which of the two dumps names it changes by version. */
export function focusIn(...dumps) {
  const m = dumps.join('\n').match(/mCurrentFocus=Window\{([0-9a-f]+) u\d+ ([^\n}]*)\}/)
  return m && { id: m[1], title: m[2] }
}

export function sizeIn(wmSize) {
  const m = wmSize.match(/Override size: (\d+)x(\d+)/) ?? wmSize.match(/Physical size: (\d+)x(\d+)/)
  return m && { width: +m[1], height: +m[2] }
}

// A bar lies along one edge of the screen and takes a small part of it. The taskbar's own window can be taller than
// the bar it draws.
const isBar = (r, screen) => {
  if (!r || r.right <= r.left || r.bottom <= r.top) {
    return false
  }
  const bottom = r.bottom === screen.height && r.right - r.left === screen.width && r.bottom - r.top <= screen.height * 0.12
  const side = (r.right === screen.width || r.left === 0) && r.bottom - r.top >= screen.height * 0.8 && r.right - r.left <= screen.width * 0.2
  return bottom || side
}

/** The rectangle the system keeps for the bar: the inset it reports, or else the window that draws it. */
export function barIn(windows, displays, screen) {
  const insets = [...displays.matchAll(new RegExp(`InsetsSource [^\\n]*?type=(?:ITYPE_NAVIGATION_BAR|TYPE_NAVIGATION_BAR|navigationBars) frame=${RECT}[^\\n]*`, 'g'))]
  const inset = insets.map(m => ({ rect: rectOf(m), visible: !/ visible=false/.test(m[0]) })).find(i => isBar(i.rect, screen))
  const drawn = windows.find(w => /^(NavigationBar\d*|Taskbar)$/.test(w.title))
  const own = drawn && isBar(drawn.frame, screen) ? drawn.frame : null
  return {
    rect: inset?.rect ?? own,
    from: inset ? 'inset' : own ? 'window' : null,
    visible: inset?.visible ?? null,
    window: drawn ? { title: drawn.title, frame: drawn.frame } : null,
  }
}

/** The dialogs the system puts over an app that stopped answering or ended. */
export const dialogsIn = windows =>
  windows.filter(w => /Application Not Responding|Application Error|AppErrorDialog|isn't responding|keeps stopping|has stopped/i.test(w.title)).map(w => w.title)

const FLAG_SECURE = 0x2000
export function flagsOf(window) {
  // The attributes run to the line that opens with the requested size, on every version.
  const attrs = window.text.match(/mAttrs=[\s\S]*?(?=\n *Requested w=)/)?.[0] ?? window.text.slice(0, 2500)
  const line = name => attrs.match(new RegExp(`(?:^|[ {])${name}=([^\\n]*)`, 'm'))?.[1].replace(/\}+\s*$/, '').trim() ?? null
  const fl = attrs.match(/\bfl=([#0-9A-Za-z_ ]*)/)?.[1].trim() ?? ''
  const secure = /\bSECURE\b/.test(fl) || (/^#?[0-9a-f]+$/.test(fl) && (parseInt(fl.replace('#', ''), 16) & FLAG_SECURE) !== 0)
  return { id: window.id, title: window.title, secure, fl, pfl: line('pfl'), sysui: line('sysui'), vsysui: line('vsysui'), apr: line('apr'), bhv: line('bhv') }
}

/** What SystemUI and the display policy decided for the buttons, one line per fact. */
export function decidedIn(displays, systemui) {
  const policy = displays.match(/(?:mLastAppearance|mLastSystemUiFlags|mNavBarOpacityMode|mNavBarColorWindowCandidate|mNavBarBackgroundWindow)[^\n]*/g) ?? []
  const own = systemui.match(/[^\n]*(?:mNavigationLight|mHasLightNavigationBar|mDarkIntensity|darkIntensity)[^\n]*/g) ?? []
  return [...new Set([...policy, ...own].map(s => s.trim().slice(0, 260)))].slice(0, 20)
}

/** The nodes of a uiautomator dump, or null when what came back is no dump. */
export function nodesIn(xml) {
  if (!xml.includes('<hierarchy')) {
    return null
  }
  const plain = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
    const of = name => plain(node.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? '')
    const box = of('bounds').match(new RegExp(RECT))
    return { texts: [of('text'), of('content-desc')].filter(Boolean), pkg: of('package'), box: rectOf(box), enabled: of('enabled') !== 'false', scrolls: of('scrollable') === 'true' }
  }).filter(n => n.box)
}
