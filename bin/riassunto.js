#!/usr/bin/env node
'use strict';
// Prints the numeric summary of last week (JSON, only numbers and area names) for the Monday email.
// Usage: STUDIO_DIR=… node bin/riassunto.js
const { createData } = require('../lib/data');

const dir = process.env.STUDIO_DIR;
if (!dir) { console.error('missing STUDIO_DIR'); process.exit(2); }
createData(dir, Date.now, { goalMinutes: require('../lib/parser').parseGoal(process.env) }).riassunto().then((r) => console.log(JSON.stringify(r)), (e) => { console.error(`study data not readable: ${e.code || 'error'}`); process.exit(1); });
