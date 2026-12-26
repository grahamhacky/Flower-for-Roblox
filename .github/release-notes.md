**Install:** download **Flower-Roblox-Setup-x.y.z.exe** below and run it. If Windows SmartScreen warns you, click **More info → Run anyway**. Installed copies update themselves from here.

**1.4.0: everything checked against the real Roblox**

Fixed
- Death sound mods (Soft, Pop, 8-bit) never played, because Roblox renamed the file. They do now.
- The UI tints missed Roblox's largest icon sheets.
- Joining a second game while Roblox was open left Play stuck on "Launching".
- A second Play click on roblox.com did nothing if the launcher was closed.
- A Roblox update or mod change could damage the files of a game you were in.
- Installs failed on slow internet. They now wait, and switch to another server if one stalls.
- Uninstalling Flower left roblox.com's Play button broken. Links now go back to Roblox.
- Discord status only worked if Discord was open first.
- Custom fonts no longer replace the Chinese, Japanese and Korean fallback font.

New
- Private server links and roblox.com share links work in the Game box.
- Skies are sharper: 1024 px, the same as Roblox's own.
- Importing a texture pack tells you how many of its files current Roblox still has.
- A clear message when Roblox closes right after starting, and a log file in `%LOCALAPPDATA%\Flower Roblox\flower.log`.
- Less CPU used in the background while you play.
