const UPDATE_PREFIXES = Object.freeze({
  desktop: 'Hoedown Showdown Team App',
  'account-manager': 'Hoedown Showdown Admin App',
  'member-app': 'Hoedown Showdown Member App'
});

function updateObjectPrefix(application, channel) {
  const prefix = UPDATE_PREFIXES[application];
  if (!prefix) throw new TypeError('Choose desktop, account-manager, or member-app as the application.');
  if (!['beta', 'stable'].includes(channel)) throw new TypeError('Choose beta or stable.');
  return `${prefix}/${channel}/`;
}

module.exports = { UPDATE_PREFIXES, updateObjectPrefix };
