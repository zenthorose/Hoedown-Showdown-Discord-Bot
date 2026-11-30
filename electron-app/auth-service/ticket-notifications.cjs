function isMessageOnlyUpdate(change) {
  const updatedFields = Object.keys(change.updateDescription?.updatedFields || {});
  return change.operationType === 'update' &&
    updatedFields.length > 0 &&
    updatedFields.every((field) =>
      field === 'messages' || field.startsWith('messages.') ||
      field === 'staffIDs' || field.startsWith('staffIDs.')
    );
}

function getAddedMessages(change) {
  const updatedFields = change.updateDescription?.updatedFields || {};
  const addedMessages = Object.entries(updatedFields)
    .filter(([field, value]) => /^messages\.\d+$/.test(field) && value && typeof value === 'object')
    .map(([, value]) => value);
  if (addedMessages.length) return addedMessages;
  return Array.isArray(updatedFields.messages) && updatedFields.messages.length
    ? [updatedFields.messages[updatedFields.messages.length - 1]]
    : [];
}

function isCustomerReply(change) {
  const ticket = change.fullDocument;
  if (!ticket || typeof ticket.userID !== 'string') return false;
  return getAddedMessages(change).some((message) =>
    message && message.authorID === ticket.userID && message.messageType !== 'staff-chat'
  );
}

function classifyTicketChange(change) {
  const collectionName = change.ns?.coll;
  if (typeof collectionName !== 'string' || !collectionName.endsWith('_Tickets')) {
    return { type: 'ignore' };
  }
  if (change.operationType === 'insert') {
    const id = change.documentKey?._id ?? change.fullDocument?._id;
    return {
      type: 'ticket-created',
      collectionName,
      ticketKey: id === undefined ? '' : `${collectionName}:${String(id)}`
    };
  }
  if (isMessageOnlyUpdate(change)) {
    return {
      type: 'ticket-message',
      collectionName,
      customerReply: isCustomerReply(change),
      ticketKey: change.documentKey?._id === undefined
        ? ''
        : `${collectionName}:${String(change.documentKey._id)}`
    };
  }
  return { type: 'tickets-resync', collectionName };
}

module.exports = { classifyTicketChange };
