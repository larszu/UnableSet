// Die Basis steht im Feld "build" der package.json, hier kommt nur die Signierung dazu.
// Siehe lz-lizenz/docs/signierung.md.
'use strict';
const { anwenden } = require('./scripts/signierung.cjs');

module.exports = anwenden(require('./package.json').build, { entitlements: 'build/entitlements.mac.plist', macOhneAdHoc: true });
