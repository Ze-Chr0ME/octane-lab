'use strict';

const X = 4096, Y = 5120, Z = 2044;
const SUPERSONIC = 2200, BALL_RADIUS = 93;
// Height bands shared by the full-rate extractor and the 10 Hz analytics: ground below GROUND_Z, high air above HIGH_AIR_Z.
const GROUND_Z = 50, HIGH_AIR_Z = 650;
// Standard soccar layout, ordered from blue's back wall to orange's.
const BOOST_PADS = [
  [0,-4240], [-1792,-4184], [1792,-4184], [-3072,-4096,1], [3072,-4096,1],
  [-940,-3308], [940,-3308], [0,-2816], [-3584,-2484], [3584,-2484],
  [-1788,-2300], [1788,-2300], [-2048,-1036], [0,-1024], [2048,-1036],
  [-3584,0,1], [-1024,0], [1024,0], [3584,0,1],
  [-2048,1036], [0,1024], [2048,1036], [-1788,2300], [1788,2300],
  [-3584,2484], [3584,2484], [0,2816], [-940,3308], [940,3308],
  [-3072,4096,1], [3072,4096,1], [-1792,4184], [1792,4184], [0,4240]
].map(([x,y,big]) => Object.freeze({ x, y, z: big ? 73 : 70, big: !!big }));

module.exports = { X, Y, Z, SUPERSONIC, BALL_RADIUS, GROUND_Z, HIGH_AIR_Z, BOOST_PADS: Object.freeze(BOOST_PADS) };
