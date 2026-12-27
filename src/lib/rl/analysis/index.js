'use strict';
const { FIELD, THRESHOLDS, RATING } = require('./util');
module.exports = { ...require('./scoreboard'), ...require('./highlights'), ...require('./review'), ...require('./kickoffs'),
  ...require('./heat'), ...require('./goalPaths'), ...require('./overview'), ...require('./detail'), FIELD, THRESHOLDS, RATING };
