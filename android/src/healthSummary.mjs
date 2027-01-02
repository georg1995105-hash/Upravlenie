import {functions, sections, versionName} from './helpGuide.mjs'
import {safeLabel} from './healthLabels.mjs'

const keys = Object.keys(functions)
export const states = {
  failed: 'Неисправно', unreachable: 'Недоступно', stale: 'Устарело',
  partial: 'Проверено частично', unknown: 'Не проверено', ok: 'Исправно'
}
export const confidence = {confirmed:'Подтверждено', partial:'Частично', none:'Нет подтверждения'}
const fields = ['source', 'observed', 'expected', 'reason', 'evidence']
const itemShape = ['key','state','attemptAt','successAt','period','maxAge','confidence',...fields]
const shape = (x, fields) => x !== null && typeof x === 'object' && !Array.isArray(x) &&
  Object.keys(x).length === fields.length && fields.every(k => Object.prototype.hasOwnProperty.call(x,k))
const epoch = n => Number.isSafeInteger(n) && n > 0 && n < 253402300800
const interval = n => Number.isSafeInteger(n) && n > 0 && n <= 172800
const invalid = () => { throw Error('Некорректная сводка') }
const own = (map, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key)
const failure = state => state === 'failed' || state === 'unreachable'

function parseItem(raw, at) {
  if (!shape(raw,itemShape) || !own(functions,raw.key) || !own(states,raw.state) ||
      !own(confidence,raw.confidence) || !interval(raw.period) || !interval(raw.maxAge)) invalid()
  const {key,state,attemptAt,successAt,period,maxAge,confidence:level} = raw
  for (const time of [attemptAt,successAt]) if (time !== null && (!epoch(time) || time > at)) invalid()
  if (attemptAt !== null && successAt !== null && successAt > attemptAt) invalid()
  const item = {key,state,attemptAt,successAt,period,maxAge,confidence:level}
  for (const field of fields) {
    const value = raw[field]
    if (typeof value !== 'string' || value.length > 150 || !value.trim()) invalid()
    // Never carry arbitrary diagnostics, links, addresses or identifiers into the view.
    item[field] = safeLabel(field, value, key, state)
    if (!item[field]) item.incomplete = true
  }
  return item
}

export function parseSummary(raw, now) {
  if (!epoch(now) || !shape(raw,['schema','at','items']) || raw.schema !== 1 ||
      !epoch(raw.at) || raw.at > now + 60 || !Array.isArray(raw.items) || raw.items.length > keys.length) invalid()
  const items = new Map()
  for (const entry of raw.items) {
    const item = parseItem(entry,raw.at)
    if (items.has(item.key)) invalid()
    items.set(item.key,item)
  }
  return {at: raw.at, items}
}

export function classify(item, now) {
  const {state,attemptAt,successAt,maxAge,confidence:level} = item
  if (attemptAt == null) return ['unknown','Время попытки не получено.']
  if (!epoch(now) || now < attemptAt) return ['partial','Проверьте время на телефоне.']
  if (state === 'stale' || now - attemptAt > maxAge) return ['stale','Срок действия измерения истёк.']
  if (item.conflict) return ['partial','Данные одного измерения расходятся.']
  if (state === 'unknown') return ['unknown','Проверка не подтверждена источником.']
  if (item.incomplete) return ['partial','Описание не распознано этой версией.']
  if (state === 'partial' || level !== 'confirmed') return ['partial','Недостаточно подтверждений.']
  if (state === 'ok' && (!successAt || successAt !== attemptAt)) return ['partial','Последняя попытка не подтверждена успехом.']
  if (failure(state) && successAt === attemptAt) return ['partial','Успех и сбой указаны одновременно.']
  return [state, '']
}

// Keep a bounded, in-session history of distinct source observations. A newer
// envelope is never evidence of recovery when it contains an older observation.
export function mergeSummary(previous, raw, now) {
  const next = parseSummary(raw, now)
  if (previous && next.at < previous.at) invalid()
  const rows = new Map()
  for (const key of keys) {
    const old = previous?.rows.get(key)
    const item = next.items.get(key) || {key,state:'unknown',confidence:'none',attemptAt:null,successAt:null}
    const history = old?.history || []
    const last = history[0]
    const earlier = last && item.attemptAt !== null && item.attemptAt < last.attemptAt
    const repeated = last && item.attemptAt === last.attemptAt
    const contradicted = repeated && item.state !== 'stale' &&
        (item.state !== last.state || item.successAt !== last.successAt || item.observed !== last.observed)
    // Keep a contradiction attached to the observation, not the latest envelope.
    // Missing/stale data, or replaying one already contradicted value, cannot
    // restore confidence. Only a strictly newer confirmed observation can.
    let conflictAt = contradicted ? item.attemptAt : old?.conflictAt
    if (conflictAt !== undefined && item.attemptAt !== null && item.attemptAt > conflictAt &&
        !earlier && ['ok','failed','unreachable'].includes(classify(item,now)[0])) conflictAt = undefined
    if (earlier || conflictAt !== undefined) item.conflict = true
    const [status] = classify(item,now)
    let incident = old?.incident
    if (failure(status) && (!incident || item.attemptAt > incident.attemptAt)) incident = item
    if (status === 'ok' && incident && item.successAt > incident.attemptAt) incident = undefined
    const remember = item.attemptAt !== null && !earlier && !repeated
    rows.set(key,{item,incident,conflictAt,history:remember ? [item,...history].slice(0,5) : history})
  }
  return {at:next.at,rows}
}

export function present(snapshot, now, saved) {
  return keys.map(key => {
    const current = snapshot?.rows.get(key)
    const item = current?.item || {key,state:'unknown',confidence:'none'}
    const [result,gap] = classify(item,now)
    let state = saved && result !== 'stale' ? 'unknown' : result
    const open = current?.incident
    const pending = open && (saved || !failure(result))
    if (pending && state==='ok') state='partial'
    const blocked = saved ? 'Нет текущего подтверждения.' : gap
    const note = pending ? 'Прежний сбой пока не снят.' : blocked
    const priority = pending ? 0 : Object.keys(states).indexOf(state)
    return {key,item,state,result,blocked,note,priority,open:pending ? open : null,history:current?.history || []}
  }).sort((a,b) => a.priority - b.priority)
}

export function age(seconds, now) {
  if (!epoch(seconds) || !epoch(now) || seconds > now) return 'время неизвестно'
  const delta = now - seconds
  if (delta < 60) return 'меньше минуты назад'
  if (delta < 3600) return Math.floor(delta/60) + ' мин назад'
  if (delta < 86400) return Math.floor(delta/3600) + ' ч назад'
  return Math.floor(delta/86400) + ' д назад'
}

// Construct a preview only from local labels, validated times and the APK version.
// In particular, never interpolate the UI facts, an API reason, object ID or proof.
export function draft(section, row, version, now) {
  const role = own(sections,section) ? sections[section][0] : 'Раздел'
  const category = own(functions,row?.key) ? functions[row.key][0] : 'Проверка'
  const state = own(states,row?.state) ? states[row.state] : states.unknown
  const checked = row?.item?.attemptAt && row.state !== 'unknown'
  return ['Проверьте состояние функции «' + category + '».',
    'Раздел — ' + role + '. Версия приложения — ' + versionName(version) + '.',
    'Результат — ' + state.toLowerCase() + '.',
    checked ? 'Последняя проверка источника — ' + age(row.item.attemptAt,now) + '.' : 'Актуальной проверки нет.',
    'Предложите безопасный следующий шаг без изменения данных.'].join('\n')
}
