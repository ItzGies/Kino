'use strict';
/**
 * news.js - What's new: one page at the first open after an update that starts a new series (0.4 -> 0.5), with
 * the series' notes below. A first install shows nothing (nothing is new to them); a series without notes neither.
 * The notes are catalog keys (kit/runtime/locales): each one a line on the page, so keep them short.
 */
const NOTES = {      // Kino 0.1: the first series (RideTube's notes were about YouTube)
    '0.6': ['YouTube is in Kino now: press YouTube at the top right', 'Home, Subscriptions, Library and Search, in Kino\'s look',
        'Search shows the creators it found, and more results as you scroll', 'Only one plays: starting a video stops the other'],
    '0.7': ['A clock and "Ends at": set your Time zone in Settings', 'On start, Kino offers to continue what you watched last',
        'Paused a while: a calm pause screen with the time left', 'YouTube mode has its own red accent'],
    '0.8': ['Movie sound: steady volume, and a dialogue boost if you like (Settings)', 'Steering wheel in a movie: a tap skips 10 s; at an episode\'s end, next episode',
        'YouTube: Sound only, for talks and music - less data, no picture'],
    '0.9': ['Series by season: Up next, the seasons as tabs, what you watched of each', 'The next episode is looked up ahead, so it starts sooner',
        'YouTube on iDrive 7: the title in the instrument cluster'],
    '0.10': ['Trailer: on a featured movie or series, played on the YouTube side', 'New episodes: a series you caught up on says when a new one is out',
        'Short on time? Library shows what fits in 15 minutes to an hour', 'YouTube: send a link from your phone with Phone at the top',
        'Settings shows the data Kino used this month'],
    '0.11': ['Stremio: link your account (Settings): Continue watching follows you, and your addons', 'Skip intro: a button during an episode\'s intro, learned from the episodes before'],
};
const TITLE = 'What\'s new in Kino {version}';

const series = (v) => String(v).split('.').slice(0, 2).join('.');
/**
 * What to show at this start: { show: series with notes, or null; seen: the series to remember }. seen: the series
 * remembered last time (undefined: none yet); existed: the app had saved settings before this start (an update).
 */
function due(seen, existed, version) {
    const now = series(version);
    if (seen === now || (seen === undefined && !existed)) return { show: null, seen: now };
    // shortcut: an update from before 0.5 with no saved setting at all counts as a first install; fine, it is rare
    return { show: NOTES[now] ? now : null, seen: now };
}

module.exports = { NOTES, TITLE, series, due };
