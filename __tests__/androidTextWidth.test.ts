import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Jest draws no text, so the suite holds the two lines of the theme that keep Android from wrapping
// a label React Native measured as one line.
const styles = readFileSync(join(__dirname, '../android/app/src/main/res/values/styles.xml'), 'utf8')
const style = (name: string): string => {
  const body = new RegExp(`<style name="${name}"[^>]*>([\\s\\S]*?)</style>`).exec(styles)?.[1]
  if (body === undefined) {
    throw new Error(`no style ${name} in styles.xml`)
  }
  return body
}

test('a drawn line breaks where React Native measured it', () => {
  expect(style('AppTheme')).toMatch(/<item name="android:textViewStyle">@style\/AppText<\/item>/)
  expect(style('AppText')).toMatch(/<item name="android:useBoundsForWidth"[^>]*>false<\/item>/)
})

test('the text style keeps the rest of the platform one', () => {
  expect(styles).toMatch(/<style name="AppText" parent="@android:style\/Widget\.Material\.TextView">/)
})
