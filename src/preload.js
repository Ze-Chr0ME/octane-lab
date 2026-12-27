'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const call = async (name, ...args) => {
  const result = await ipcRenderer.invoke(`rl:${name}`, ...args);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const on = name => cb => {
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(`rl:${name}`, listener);
  return () => ipcRenderer.removeListener(`rl:${name}`, listener);
};
contextBridge.exposeInMainWorld('rlAPI', {
  env: () => call('env'),
  profile: () => call('profile'),
  summaries: who => call('summaries', who),
  progress: who => call('progress', who),
  lobby: who => call('lobby', who),
  goals: (ids, who) => call('goals', ids, who),
  saveCard: png => call('saveCard', png),
  getSettings: () => call('getSettings'),
  setSettings: patch => call('setSettings', patch),
  listMatches: () => call('listMatches'),
  match: (id, who) => call('match', id, who),
  replay: id => call('replay', id),
  heat: opts => call('heat', opts),
  players: () => call('players'),
  matches: who => call('matches', who),
  allHighlights: who => call('allHighlights', who),
  rescan: () => call('rescan'),
  importReplay: () => call('importReplay'),
  openReplayFolder: () => call('openReplayFolder'),
  reveal: file => call('reveal', file),
  clipStatus: () => call('clipStatus'),
  installPlugin: () => call('installPlugin'),
  record: (items, opts) => call('record', items, opts),
  cancelRecord: () => call('cancelRecord'),
  onRecord: on('recordUpdate'),
  scanHistory: () => call('scanHistory'),
  cancelHistory: () => call('cancelHistory'),
  onHistory: on('historyUpdate'),
  updateState: () => call('updateState'),
  checkUpdate: () => call('checkUpdate'),
  installUpdate: () => call('installUpdate'),
  onUpdate: on('updateState'),
  listClips: () => call('listClips'),
  deleteClip: id => call('deleteClip', id),
  montage: (ids, name, opts) => call('montage', ids, name, opts),
  onMontage: on('montageUpdate'),
  watchInGame: (matchId, highlightId) => call('watchInGame', matchId, highlightId),
  openPath: p => call('openPath', p),
  onMatchAdded: on('matchAdded'),
  onScanProgress: on('scanProgress'),
  getZoom: () => webFrame.getZoomFactor(),
  setZoom: z => webFrame.setZoomFactor(Math.max(.7, Math.min(2, Number(z) || 1)))
});
