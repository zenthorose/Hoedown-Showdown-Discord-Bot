const assert = require('node:assert/strict');
const test = require('node:test');
const { classifyTicketChange } = require('./ticket-notifications.cjs');

test('classifies ticket creation and other ticket changes for resync', () => {
  assert.deepEqual(classifyTicketChange({
    operationType: 'insert',
    ns: { coll: 'player_Tickets' },
    documentKey: { _id: 'ticket-1' }
  }), {
    type: 'ticket-created',
    collectionName: 'player_Tickets',
    ticketKey: 'player_Tickets:ticket-1'
  });
  assert.deepEqual(classifyTicketChange({
    operationType: 'update',
    ns: { coll: 'player_Tickets' },
    updateDescription: { updatedFields: { status: 'Closed' } }
  }), { type: 'tickets-resync', collectionName: 'player_Tickets' });
});

test('classifies new member and staff replies while excluding internal staff chat', () => {
  const change = {
    operationType: 'update',
    ns: { coll: 'player_Tickets' },
    documentKey: { _id: 'ticket-1' },
    updateDescription: {
      updatedFields: {
        'messages.3': { authorID: 'member-1', content: 'I need help.' },
        'staffIDs.0': 'staff-1'
      }
    },
    fullDocument: { userID: 'member-1', staffIDs: ['staff-1'] }
  };
  assert.deepEqual(classifyTicketChange(change), {
    type: 'ticket-message',
    collectionName: 'player_Tickets',
    memberReply: true,
    staffReply: false,
    ticketKey: 'player_Tickets:ticket-1'
  });

  change.updateDescription.updatedFields['messages.3'] = {
    authorID: 'staff-1',
    content: 'Reply sent.'
  };
  assert.deepEqual(
    [classifyTicketChange(change).memberReply, classifyTicketChange(change).staffReply],
    [false, true]
  );

  change.updateDescription.updatedFields['messages.3'] = {
    authorID: 'staff-1',
    messageType: 'staff-chat',
    content: 'Internal note.'
  };
  assert.deepEqual(
    [classifyTicketChange(change).memberReply, classifyTicketChange(change).staffReply],
    [false, false]
  );
});

test('ignores edits and collections outside the ticket namespace for sounds', () => {
  assert.equal(classifyTicketChange({
    operationType: 'update',
    ns: { coll: 'player_Tickets' },
    updateDescription: { updatedFields: { 'messages.0.content': 'edited' } },
    fullDocument: { userID: 'member-1', staffIDs: ['staff-1'] }
  }).staffReply, false);
  assert.deepEqual(classifyTicketChange({
    operationType: 'insert',
    ns: { coll: 'Members' }
  }), { type: 'ignore' });
});
