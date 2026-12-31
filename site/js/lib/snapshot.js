// Four real block headers, saved so the page has true figures when it cannot reach the network.
//
// Source: the AWS Public Blockchain Data set (Bitcoin blocks, daily files), read on 29 Dec 2026.
// Nothing here is taken on trust. tests/unit/snapshot.test.js rebuilds each hash from the 80
// bytes below, checks each one meets its own target, checks that block 981,792 points back at
// block 981,791, and reproduces the real difficulty adjustment between them from the timestamps.
// A header that hashes below a target this small is its own proof that the work was done.
//
// The heights are the one thing a header does not carry. They come from the data set.

/**
 * @typedef {object} SnapshotBlock
 * @property {number} height
 * @property {string} headerHex  The 80 bytes, 160 hex characters.
 */

/** The newest block in the snapshot. Use it where a live figure is unavailable, and say so. */
export const SNAPSHOT_TIP = Object.freeze({
  height: 982078,
  headerHex:
    "0000332eccfee4608ff13748c0e45adb568ccccced1aef20188601000000000000000000" +
    "8f31e4fa734712ad6a0bb6e382dd61a7d255eaaa7c7fa9e59497991a54c42be4" +
    "08f6326bda38021762458065",
});

/**
 * The most recent difficulty adjustment before the snapshot, as three real blocks:
 * the first block of the period that ended, its last block, and the first block of the next
 * period, which carries the new target.
 */
export const SNAPSHOT_RETARGET = Object.freeze({
  periodFirst: Object.freeze({
    height: 979776,
    headerHex:
      "00e0a628f35c793db65a724843b054e894fe3aca2b233df807b901000000000000000000" +
      "07c800182295e6278f4f7478317b213d1b542c2dde120eafe214855d495c94ad" +
      "d8f41c6b09170217400abc28",
  }),
  periodLast: Object.freeze({
    height: 981791,
    headerHex:
      "00600420057f1081ce34b280a73eeb8483b82d127e197931f29400000000000000000000" +
      "8f77854dcb2477665f3ca2ebc2085317fe4fbf57afe4bb8350a894dba8ba834e" +
      "8494306b091702178c1c926f",
  }),
  nextFirst: Object.freeze({
    height: 981792,
    headerHex:
      "008046264a2fc969abd99050f95cf0b59bafb4d4f786388e874b00000000000000000000" +
      "4857199beb8cb581f855a124dd7ddc362e7adb8fdc7603b820b7c43774dd781a" +
      "5f9d306bda38021748456c16",
  }),
});

/** Where the snapshot came from, for "Numbers and sources". */
export const SNAPSHOT_SOURCE = "AWS Public Blockchain Data, Bitcoin blocks, read 29 Dec 2026";
