# Trome enterprise policies

`policies.json` is copied to `<install>/distribution/policies.json` by
`static/gecko/pref/override.{sh,ps1}` and the local packager (and into the dev
runtime by the dev tooling).

## Vietnamese UI by default

Only `RequestedLocales: ["vi", "en-US"]` is needed:

1. The policy sets `intl.locale.requested` to `vi,en-US`. It is applied once
   per change of the policy value, so a user who later picks another language
   in Settings or the welcome page keeps it.
2. On startup Floorp's `I18n-Utils.sys.mts` (`installLangPackAsRequested`)
   sees the requested locale and asks AMO, through Firefox's
   `LangPackMatcher`, for the Vietnamese language pack **for the running
   Firefox version**, then installs it (plus the vi spelling dictionary). The
   UI switches to Vietnamese live, without a restart.
   Once the pack is installed (`Services.locale.availableLocales` has `vi`),
   later starts skip the AMO request entirely.
3. Offline, or while it downloads, Firefox's own UI stays in English. Nothing
   breaks; the failure is only logged to the Browser Console, and the next
   start with network installs the pack. Trome's own pages and strings
   (Trome Home, Hub, welcome) already show Vietnamese in the meantime,
   because `I18n-Utils` puts an explicitly requested locale first when its
   pack is missing (`localesForTromeStrings` in `lang-pack-match.ts`).

**Existing profiles switch too.** The policy is new, so on the first start
after updating, an existing profile's `intl.locale.requested` is set to
`vi,en-US` once, even if it used English before. This is intended (the user
wants Vietnamese). Choosing another language afterwards sticks, because the
policy only re-applies when its value changes.

So no language pack URL or version is pinned here. A language pack only
works with one Firefox major version (`strict_max_version: 162.*`), and
`LangPackMatcher` asks AMO with the current app version, so moving the
runtime to 163 needs no change here. An installed pack is also updated by
the add-on update check (`app.update.langpack.enabled`).

We do not pin `ExtensionSettings` → `langpack-vi@firefox.mozilla.org` to an
`ftp.mozilla.org/pub/firefox/releases/<version>/win64/xpi/vi.xpi` URL. That
works too (checked with 162.0.1), but it must be edited on every Firefox major
upgrade, and it duplicates step 2.

Checked on 2026-12-29 with fresh profiles:
- Dev runtime 162.0.1 (en-US only), this file: Floorp installed AMO's
  `vietnamese_language_pack-162.0.20261224` and the UI was Vietnamese about
  30 s after first start. With all traffic sent to a dead proxy, it started in
  English and showed no error.
- Same profile, second start: no request to the language-tools API
  (checked by pointing `extensions.getAddons.langpacks.url` to a logging
  proxy: 1 request on the first start, 0 on the second).
- Installed Trome 162.0.1, earlier variant with the pinned ftp URL as well:
  the UI was Vietnamese on first start.

Dev builds only: `LegacyBranding.test.mts` fails in the dev runtime once a
language pack is active, because the dev `noraneko.manifest` lacks the
`chrome://branding/locale/brand.properties` override that packaged builds
have (`bridge/loader-features/vite.config.ts`). Packaged Trome has it.
