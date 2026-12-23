// Core's stand-in knows this customer.
export const CUSTOMER = 'customer-88001122';

/** A past conversation from an old inbox: the customer asked, a member answered, then a note. */
export const pastConversation = (channelId: string, id = 'old-conversation-1') => ({
  id,
  channelId,
  customerId: CUSTOMER,
  assigneeId: 'agent',
  status: 'resolved' as const,
  createdAt: '2025-03-01T09:00:00Z',
  resolvedAt: '2025-03-01T12:00:00Z',
  messages: [
    // Out of order, as an export may list them.
    {
      id: `${id}-reply`,
      from: 'team' as const,
      userId: 'agent',
      content: '',
      html: '<p>We have <strong>two</strong> rooms left</p>',
      createdAt: '2025-03-01T09:05:00Z',
    },
    {
      id: `${id}-ask`,
      from: 'customer' as const,
      content: 'Is a room free on Friday?',
      attachments: [{ url: 'https://old.example.mn/read-file?key=photo.jpg', name: 'photo.jpg' }],
      createdAt: '2025-03-01T09:00:00Z',
    },
    {
      id: `${id}-note`,
      from: 'team' as const,
      userId: 'agent',
      content: 'Booked by phone',
      internal: true,
      createdAt: '2025-03-01T09:30:00Z',
    },
  ],
});
