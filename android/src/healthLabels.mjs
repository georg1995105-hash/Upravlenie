// Strict schema 1 vocabulary. Never present unrecognized diagnostic text, even as a link.
export const sources = {
  vpn: ['Проверки VPN','Обе проверки пройдены','Диагностика и пробы'],
  control: ['Контроль служб','Службы отвечают','Сигнал и службы'],
  shop: ['Проверки магазина','Все пути отвечают','Три пути доступа'],
  panel: ['Монитор панели','Панель отвечает','Ответ панели'],
  bot: ['Монитор бота','Обработчик отвечает','Контейнер и обработчик'],
  payments: ['Сверка оплат','Сверка завершена','Полнота сверки'],
  backups: ['Проверка копий','Восстановление проверено','Этапы восстановления'],
  tls: ['Проверка сертификатов','Запас от двух недель','Срок действия'],
  rent: ['Календарь аренды','Все сроки известны','Полнота календаря'],
  app: ['Сборщик приложения','Сводка обновляется','Свежесть данных'],
  dns: ['Проверка DNS','Адреса совпадают','Две точки проверки']
}
export const measurements = {
  ok: ['В норме','Проверка пройдена'],
  failed: ['Обнаружен сбой','Проверка выявила ошибку'],
  unreachable: ['Нет связи','Нет ответа от источника'],
  partial: ['Неполная проверка','Проверены не все условия'],
  stale: ['Данные устарели','Пропущено обновление'],
  unknown: ['Нет данных','Нет подтверждения']
}

export function safeLabel(field, value, key, state) {
  const [source,expected,evidence] = sources[key]
  const [observed,reason] = measurements[state]
  const label = {source,expected,evidence,observed,reason}[field]
  return label === value ? label : null
}
