import { createTicket, findOrCreateCustomer } from './tickets.js';

// Shared by the public help-center form and the public API: find or create the customer, then open a ticket.
export async function intakeTicket({ org, name, email, subject, message, priority, category, metadata = {}, source = 'web', allowUrgent = false, files = [] }) {
  const requester = await findOrCreateCustomer({ orgId: org.id, email, name });
  // Anonymous callers cannot jump the queue by claiming "urgent".
  const safePriority = priority === 'urgent' && !allowUrgent ? 'high' : priority;
  return createTicket({ org, requester, subject, description: message, priority: safePriority, category, metadata, source, files });
}
