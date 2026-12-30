'use strict';
/**
 * The Stremio page (Kino 0.11, cap stremio of kn-kino-d 0.1.18): link a Stremio account, so Continue watching follows
 * you between Kino and Stremio (TV, phone, computer) and Kino uses the account's addons. Linking is Stremio's own
 * "link a device": a code shown here (and a QR code of link.stremio.com with it), approved on a phone; Kino never sees
 * a password. The movie service keeps the key and does the syncing (native/kn-kino-d/stremio.js).
 *
 *   const page = require('./stremio')({ model (kino), changed, say, fit, t, message, C, QR, focus, X0, TOP, H, W, OFF, OFF2 });
 *   page.draw(cv)        mode 'stremio'
 *   page.open()          asks the state (the page opened)
 */
module.exports = function stremioPage(o) {
    const { t, C, QR, H, W } = o;
    const LIT = { literal: true }, LITB = { literal: true, font: 'bold' };
    let armed = 0;   // Unlink: pressed twice within 5 s
    const send = (cmd, x) => o.model.send(Object.assign({ cmd }, x || {}));
    const page = {
        open() { send('stremio'); },
        draw(cv) {
            const m = o.model, X0 = o.X0, TOP = o.TOP, s = m.stremio;
            if (!m.connected) return o.say(cv, o.OFF, o.OFF2);
            if (!m.can('stremio')) return o.say(cv, t('Linking Stremio needs a newer Kino service: update Kino in the Store'));
            if (!s) { if (!page.asked) { page.asked = true; page.open(); } return o.say(cv, t('Please wait...')); }
            const bottom = H + (cv.own ? cv.extra : 0);
            const tw = cv.text('Stremio', X0, TOP + 44, 30, '#ffffff', LITB);
            const head = s.state === 'signed_in' ? (s.syncing ? t('Syncing...') : t('Linked')) : s.state === 'code' ? t('Waiting for your phone') : t('Not linked');
            cv.text(o.fit(cv, head, 22, 600, LIT), X0 + tw + 18, TOP + 44, 22, s.state === 'signed_in' ? '#35d07f' : C.dim, LIT);
            let y = TOP + 100;
            const line = (x, str, size, color, bold) => { cv.text(o.fit(cv, str, size, W - x - 40, bold ? LITB : LIT), x, y, size, color, bold ? LITB : LIT); y += size + 18; };
            const buttons = [];
            if (s.state === 'code') {
                // the QR code (link.stremio.com with the code) on the left; the steps and the code itself right of it
                const url = s.link || 'https://link.stremio.com';
                const n = (() => { try { return QR.encode(url).length; } catch (e) { return 0; } })();
                const mod = n ? Math.max(4, Math.min(10, Math.floor((bottom - TOP - 60) / (n + 8)))) : 0, side = (n + 8) * mod;
                let x = X0;
                if (n) { QR.draw(cv, url, X0, TOP + 70, mod); x = X0 + side + 48; }
                y = TOP + 112;
                line(x, t('1. Scan this code with your phone, or open link.stremio.com'), 30, C.text);
                line(x, t('2. Sign in to Stremio there and enter this code:'), 30, C.text);
                cv.text(s.code || '', x, y + 52, 72, C.amber, { literal: true, font: 'bold', spacing: 10 });
                y += 96;
                line(x, t('Kino never sees your password. The code works for 5 minutes.'), 22, C.dim);
                buttons.push([t('Cancel'), () => send('stremio_cancel'), 'stremio:cancel', x]);
            } else if (s.state === 'signed_in') {
                line(X0, s.email ? o.message('Linked to {email}', { email: s.email }) : t('Linked to your Stremio account'), 30, C.text, true);
                line(X0, s.syncing ? t('Syncing...') : s.synced ? o.message('Last sync: {minutes} min ago', { minutes: Math.max(0, Math.round((Date.now() - s.synced) / 60000)) }) : t('Not synced yet'), 24, C.dim);
                line(X0, t('Continue watching follows you between Kino and Stremio on your TV, phone or computer. Kino syncs when it opens, every 10 minutes and after a film or episode.'), 22, C.dim);
                line(X0, s.addons ? t('Addons: your own, and those of your Stremio account') : t('Addons: Kino keeps its own list'), 24, C.text);
                if (s.error) line(X0, s.error, 22, '#ffb3b3');
                // the account's profiles (Stremio Supporters): each has its own Continue watching
                if (s.profiles && s.profiles.length > 1) {
                    line(X0, t('Profile: use the one you watch with on your TV'), 24, C.text);
                    let px = X0;
                    s.profiles.forEach((p, i) => {
                        const on = p.id === s.profile, key = 'stremio:profile' + i, f = o.focus() === key, w = Math.max(120, cv.textWidth(p.name, 24, LITB) + 56);
                        if (px + w > W - 40) return;
                        cv.roundRect(px, y - 14, w, 56, 28, f ? '#ffffff' : on ? C.red : '#1b212d');
                        cv.text(p.name, px + w / 2, y + 23, 24, f ? '#0f0f0f' : '#ffffff', { literal: true, font: 'bold', align: 'center' });
                        if (cv.own) cv.target(px, y - 14, w, 56, () => { if (!on) send('stremio_profile', { id: p.id }); }, key, 28);
                        px += w + 14;
                    });
                    y += 66;
                }
                buttons.push([t('Sync now'), () => send('stremio_sync'), 'stremio:sync', null, true]);
                buttons.push([s.addons ? t('Use Kino\'s own addons') : t('Use my Stremio addons'), () => send('stremio_addons', { on: !s.addons }), 'stremio:addons']);
                buttons.push([armed > Date.now() ? t('Press again to unlink') : t('Unlink'), () => {
                    if (armed > Date.now()) { armed = 0; send('stremio_unlink'); } else { armed = Date.now() + 5000; setTimeout(o.changed, 5100); }
                    o.changed();
                }, 'stremio:unlink', null, false, '#ff6b6b']);
            } else {
                line(X0, t('Link your Stremio account'), 30, C.text, true);
                line(X0, t('Continue watching follows you between Kino and Stremio on your TV, phone or computer, and Kino can use your Stremio addons.'), 24, C.dim);
                line(X0, t('You approve it on your phone with a short code: Kino never sees your password.'), 24, C.dim);
                if (s.error) line(X0, s.error, 24, '#ffb3b3');
                buttons.push([t('Link Stremio'), () => send('stremio_link'), 'stremio:link', null, true]);
            }
            // the buttons along the bottom
            const btnH = 76, by = bottom - btnH - 20;
            let bx = null;
            buttons.forEach(([label, run, key, x0, primary, color]) => {
                if (bx === null) bx = x0 || X0;
                const bw = Math.max(240, cv.textWidth(label, 28, LITB) + 72), f = o.focus() === key;
                cv.roundRect(bx, by, bw, btnH, 38, f ? '#ffffff' : primary ? C.red : '#1b212d');
                if (color && !f) cv.strokeRoundRect(bx, by, bw, btnH, 38, 2, color);
                cv.text(label, bx + bw / 2, by + 48, 28, f ? '#0f0f0f' : color || '#ffffff', { literal: true, font: 'bold', align: 'center' });
                if (cv.own) cv.target(bx, by, bw, btnH, run, key, 38);
                bx += bw + 18;
            });
            return undefined;
        }
    };
    return page;
};
