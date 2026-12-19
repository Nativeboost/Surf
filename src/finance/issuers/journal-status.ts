// Shared by the read model and the admin UI. Filter by the displayed status,
// not the inbox processingStatus (which is a different concept).
export const journalStates: Record<string, [string, string]> = {
  'payment.confirmed': ['ok', 'Подтверждён'],
  'payout.pending': ['wait', 'В обработке'],
  'payout.completed': ['ok', 'Выполнена'],
  'payout.failed': ['fail', 'Отклонена'],
  'card.paid': ['wait', 'Выпускается'],
  'card.issued': ['ok', 'Выпущена'],
  'card.returned': ['ok', 'Возврат'],
  'card.failed': ['fail', 'Ошибка'],
  'topup.paid': ['wait', 'В обработке'],
  'topup.completed': ['ok', 'Зачислено'],
  'topup.failed': ['fail', 'Ошибка'],
  'balance.credited': ['ok', 'Зачислено'],
  pending: ['wait', 'В обработке'],
  success: ['ok', 'Выполнена'],
  failed: ['fail', 'Отклонена'],
  reversed: ['neutral', 'Отменена'],
};

export const journalStatuses = [...new Set(Object.values(journalStates).map(([, label]) => label)), 'Нет статуса'];
