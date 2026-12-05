import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { routeLightningUrl, setDeeplinkHandler } from '../src/wallet/deeplink'
import { WIDGET_RETURN_URL } from '../src/wallet/satsfactionWidget'

// The return a partner's purchase page offers is the one https link the app answers. It is verified on
// www, never on the apex, which is the LNURL server's, and it carries nothing, so all it can do is bring
// the app forward.

// Read as it is: no comment in the manifest carries an attribute these checks match.
const manifest = readFileSync(join(__dirname, '../android/app/src/main/AndroidManifest.xml'), 'utf8')
const filters = [...manifest.matchAll(/<intent-filter([^>]*)>([\s\S]*?)<\/intent-filter>/g)].map(m => ({
  attrs: m[1],
  body: m[2],
}))
const https = filters.filter(f => /android:scheme="https"/.test(f.body))

test('one https filter, verified, on www and the one fixed path', () => {
  const url = new URL(WIDGET_RETURN_URL)
  expect(https).toHaveLength(1)
  const [filter] = https
  expect(filter.attrs).toMatch(/android:autoVerify="true"/)
  expect(filter.body).toMatch(/android\.intent\.action\.VIEW/)
  expect(filter.body).toMatch(/android\.intent\.category\.BROWSABLE/)
  const data = [...filter.body.matchAll(/<data([^>]*)\/>/g)].map(m => m[1])
  expect(data).toHaveLength(1)
  expect(data[0]).toContain(`android:host="${url.host}"`)
  expect(data[0]).toContain(`android:path="${url.pathname}"`)
  expect(data[0]).not.toMatch(/pathPrefix|pathPattern|pathAdvancedPattern/)
})

test('no filter answers the apex, http or another host', () => {
  expect(manifest).not.toMatch(/android:host="usevoltz\.app"/)
  expect(filters.filter(f => /android:scheme="http"/.test(f.body))).toHaveLength(0)
  expect([...manifest.matchAll(/android:host="([^"]+)"/g)].map(m => m[1])).toEqual(['www.usevoltz.app'])
})

test('the return reaches the app and opens nothing in it', () => {
  const opened: string[] = []
  setDeeplinkHandler(destination => opened.push(destination))
  routeLightningUrl(WIDGET_RETURN_URL)
  routeLightningUrl('lightning:lnbc1control')
  setDeeplinkHandler(null)
  expect(opened).toEqual(['lightning:lnbc1control'])
})
