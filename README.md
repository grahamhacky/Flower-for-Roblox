# Flower Roblox

A Roblox launcher in the Flower Client style: the same ASCII bloom intro, the same dark rose look.
It installs and updates the official Roblox Player itself, then adds engine settings, mods and
Discord presence on top. Windows only, because the Roblox Player is Windows only.

## Download

Get **Flower Roblox Setup** from [Releases](https://github.com/grahamhacky/Flower-for-Roblox/releases/latest). Run it, and if Windows SmartScreen warns you, click **More info → Run anyway**.

## What it does

**Play**
- Press **Play** with the box empty to open the Roblox app, or paste a game link / place ID to join that game directly.
- Private server links and roblox.com share links work too.
- **Recent** remembers the games you joined (read from Roblox's own log), one click to jump back in.
- Add your Roblox username in Settings to show your avatar. It's public info only; Flower never asks for your password.

**Works with roblox.com**
- Flower registers itself for `roblox-player:` and `roblox:` links, so pressing Play on the website
  opens a small Flower window that updates Roblox, applies your settings and starts the game.
- Turn this off in Settings → "Open Roblox links with Flower".

**Engine** (ClientAppSettings.json)
- Presets: Stock, Performance, Balanced, Quality, Potato, Competitive, Lite.
- Graphics API, anti-aliasing, texture quality, graphics level, exclusive fullscreen, DPI scaling,
  grass distance, grass movement, union detail, frozen lighting, grey sky.
- CPU priority for the game process, and an option to skip the update check so the installed build starts instantly.
- Advanced box for your own flags, with a live preview of the file.
- Since late 2025 Roblox only accepts Fast Flags on its official allowlist. Every built-in setting uses
  allowlisted flags only. Custom flags that aren't on the list are marked yellow, because Roblox ignores them.

**Mods** (gallery)
- **The Flower look:** one click turns on Flower UI, the Flower cursor, Inter, Soft sounds and the Dusk sky.
- **Flower UI** (experimental): tints Roblox's top-bar, menu and app icons rose, and replaces the loading spinner.
  The tint is applied on your PC to your own Roblox files at launch, so none of Roblox's images ship with Flower.
- **Mint UI / Lilac UI:** the same tint as Flower UI in other colours.
- **Skies:** Flower Dusk, Pastel, Clear Day, Night Bloom, Aurora, Deep Space, Sunrise, Storm, Neon, Frost,
  plus **Shuffle each launch**. Skies replace Roblox's default sky
  (`PlatformContent/pc/textures/sky/sky512_*.tex`), so they show in games that don't set their own.
- **Sky from a 360° photo:** pick any equirectangular panorama (PNG/JPG, about 2:1) and Flower turns it into a seamless sky.
- **Import pack (.zip):** sky packs (`sky512_*.tex`) or anything in Roblox's folder layout, including packs made for
  Bloxstrap-style launchers. Flower tells you how many of the files current Roblox still has. Roblox streams grass, brick and most
  other materials from its servers now, so texture packs can only change studs, plastic, water and skies.
- **Cursors:** Flower, Bloom, Dot, Crosshair, Ring, Square, Arrow.
- **Sounds:** Soft (jump, land, footsteps, swim, falling, death), Pop (death only), Quiet steps, 8-bit.
- **Fonts:** Inter, Nunito, JetBrains Mono, Poppins, Space Grotesk (OFL-licensed; regular and bold faces).
- **Your own:** a custom cursor PNG, a custom .ttf/.otf, and the Modifications folder (Roblox's layout, e.g. `content/sounds/oof.ogg` and `ouch.ogg` are the death sound).
- Cursor, sound, font and sky packs are pick-one. Your own files win over the gallery.
- Originals are backed up and restored when you switch anything off. No reinstall needed.
- `tools/make_assets.py` and `tools/make_skies.py` regenerate every bundled cursor, sound, spinner, font and sky.
  Sky faces are DDS (DXT1, with mips) in Roblox's own layout (Bk → Rt → Ft → Lf turning right), checked against the default sky's edges.

**Discord presence**
- Shows the game name, icon, creator and time played, with a "View game" button.
- Needs a Discord App ID: discord.com/developers → New Application → name it "Roblox" → copy the Application ID into Mods → Discord.

## Where files go

`%LOCALAPPDATA%\Flower Roblox\`
- `Versions\version-…\`: the Roblox install (old versions are removed after an update)
- `Modifications\`: your mod files
- `Settings.json`, `State.json`

## Building

Easiest: push this folder to a GitHub repo. The included workflow builds on Windows,
then **Actions → latest run → Artifacts → FlowerRoblox-Setup**. Push a tag like `v1.0.1`
to publish a release. The launcher's auto-update reads releases from the repo set in `package.json → build.publish`.

Locally on Windows (Node 20+):

```powershell
npm.cmd install
npm.cmd start        # run it
npm.cmd test         # install/mod/flag tests against a fake Roblox CDN
npm.cmd run test:ui  # clicks through the whole app
npm.cmd run test:real # downloads the real Roblox and checks every mod still fits
npm.cmd run dist     # installer in dist\
```

## How the install works

1. `clientsettingscdn.roblox.com/v2/client-version/WindowsPlayer` → live build (`version-…`)
2. `setup.rbxcdn.com/<version>-rbxPkgManifest.txt` → package list with MD5s (mirrors are tried if one fails)
3. Each zip is downloaded, MD5-checked and unpacked into the folder layout Roblox expects
4. `AppSettings.xml` is written, then `RobloxPlayerBeta.exe` is started with the game link

If Roblox can't be reached, Flower launches the build it already has.

## Notes

- Not code-signed. Windows SmartScreen will warn the first time: **More info → Run anyway**.
- Roblox's new app needs Microsoft WebView2, which Windows 10/11 already include.
- Flower reads Roblox's log file to know which game you're in. It doesn't touch the game process. No injection, no exploits.
