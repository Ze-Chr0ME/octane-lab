'use strict';
// The update button in the top bar. It only shows while an update downloads or waits for a restart.
let U = { status: 'idle' }, updatePop = null;
const updateText = u => ({ checking: 'Checking for updates', current: 'You have the latest version.', available: `Version ${u.latest} is out. This copy runs from the source, so update it with git pull.`,
  downloading: `Downloading version ${u.latest}, ${Math.round(100 * u.progress)}%`, ready: `Version ${u.latest} is ready.`, error: `Could not update: ${u.error}` })[u.status] || '';
const restartToUpdate = () => guard(() => api.installUpdate());
function paintUpdate(u) {
  U = u;
  const btn = $('#update'), ready = u.status === 'ready';
  btn.hidden = !ready && u.status !== 'downloading'; btn.className = `get ${ready ? 'done' : 'running'}`; btn.title = updateText(u);
  btn.replaceChildren(...[ready ? null : h('span', { class: 'fill', style: { width: `${100 * u.progress}%` } }), ready ? ic('down') : h('span', { class: 'spin' }), h('span', {}, ready ? 'Update ready' : 'Updating')].filter(Boolean));
  if (updatePop) updatePop.el.replaceChildren(...updatePanel());
  const line = $('#update-line'); if (line) line.replaceChildren(...updateLine());
}
const updatePanel = () => [h('h2', {}, `Version ${U.latest}`), U.notes ? h('p', { class: 'muted small', style: { whiteSpace: 'pre-line', maxHeight: '40vh', overflow: 'auto' } }, U.notes) : null,
  h('p', { class: 'muted small', style: { marginTop: '10px' } }, U.status === 'ready' ? 'Restart now, or just keep going: it installs by itself when you close Octane Lab.' : updateText(U)),
  U.status === 'ready' ? h('button', { class: 'btn primary', onclick: restartToUpdate }, 'Restart to update') : null].filter(Boolean);
const updateLine = () => [h('span', { class: 'muted grow' }, updateText(U)), U.status === 'ready' ? h('button', { class: 'btn primary', onclick: restartToUpdate }, 'Restart to update')
  : h('button', { class: 'btn', disabled: ['checking', 'downloading'].includes(U.status), onclick: () => guard(() => api.checkUpdate()) }, 'Check now')];
function setupUpdate() {
  $('#update').onclick = () => { const p = popover($('#update'), updatePanel(), { cls: 'get-pop', end: true, onclose: () => { updatePop = null; } }); if (p) updatePop = p; };
  api.onUpdate(paintUpdate); void api.updateState().then(paintUpdate);
}
