'use strict';
/* Screenshot harness: `xvfb-run electron test/shoot.js <outDir> [boot]` */
const path = require('path');
const fs = require('fs');
const { app } = require('electron');

const out = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith('-') && !a.endsWith('.js')) || 'shots');
const bootMode = process.argv.includes('boot');
fs.mkdirSync(out, { recursive: true });
if (bootMode) process.argv.push('roblox-player:1+launchmode:play+gameinfo:XYZ+placelauncherurl:https%3A%2F%2Fassetgame.roblox.com%2Fgame%2FPlaceLauncher.ashx%3FplaceId%3D1818');
app.commandLine.appendSwitch('force-device-scale-factor', '1');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('browser-window-created', (_e, w) => {
  w.webContents.once('did-finish-load', async () => {
    const shot = async (name) => fs.writeFileSync(path.join(out, name + '.png'), (await w.webContents.capturePage()).toPNG());
    const js = (code) => w.webContents.executeJavaScript(code);
    if (bootMode) {
      await wait(4200); await shot('boot');
      await wait(2500); await shot('boot-later');
      app.exit(0);
      return;
    }
    await wait(1500); await shot('0-intro');
    await wait(5200); await shot('1-home');
    await js(`document.querySelector('#game-input').value='https://www.roblox.com/games/1818/Classic-Crossroads'; document.querySelector('#game-input').dispatchEvent(new Event('input'));`);
    await wait(900); await shot('2-home-link');
    for (const p of ['engine', 'mods', 'settings', 'log']) {
      await js(`document.querySelector('.nav[data-page=${p}]').click()`);
      await wait(1500); await shot('3-' + p);
    }
    await js(`document.querySelector('.nav[data-page=mods]').click(); document.querySelector('#bundle-btn').click()`);
    await wait(1800); await shot('6-mods-flower-look');
    await js(`document.querySelector('.group .shuffle') && document.querySelector('#page-mods').scrollTo(0, document.querySelector('.packs.skies').offsetTop - 160)`);
    await wait(2500); await shot('7s-mods-skies');
    await js(`document.querySelector('#page-mods').scrollTop = 520`);
    await wait(900); await shot('7-mods-gallery');
    await js(`document.querySelector('#page-mods').scrollTop = 1000`); await wait(900); await shot('7b-mods-fonts');
    await js(`document.querySelector('#page-mods').scrollTop = 99999`);
    await wait(900); await shot('8-mods-bottom');
    await js(`document.querySelector('.nav[data-page=engine]').click(); document.querySelector('[data-preset=performance]').click()`);
    await wait(1200);
    await js(`document.querySelector('#page-engine').scrollTop = 99999`);
    await wait(600); await shot('4-engine-advanced');
    await js(`document.querySelector('.nav[data-page=home]').click(); document.querySelector('#play').click()`);
    await wait(1800); await shot('5-play-scatter');
    app.exit(0);
  });
});

require('../main.js');
