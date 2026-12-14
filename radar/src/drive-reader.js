'use strict';
// Chỉ nhận đường dẫn, không mở SQLite hay khởi động Radar trong worker.
const { parentPort, workerData } = require('node:worker_threads');
const { scan } = require('./drive');
parentPort.postMessage(scan(workerData));
