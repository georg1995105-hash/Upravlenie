import React, {useEffect, useRef, useState} from 'react'
import {Activity, Check, ChevronLeft, ChevronRight, Circle, Copy, Play, Plus, Search, Server, TriangleAlert} from 'lucide-react'
import {api} from './request'
import {Chips} from './features'

type Step = {id: string, label: string, state: string, detail?: string}
type VpsForm = {name: string, ip: string, currentPort: number, newPort: number}
type Vps = {
 id: string
 name?: string
 ip: string
 currentPort?: number
 newPort?: number | null
 port?: number
 state: string
 stage?: string
 reason?: string
 steps?: Step[]
 candidateFingerprint?: string
 fingerprint?: string
 bootstrapCommand?: string
 bootstrapTtlSeconds?: number
 canRepairApt?: boolean
 commandDeadline?: number
 rebootRequired?: boolean
 retryAvailable?: boolean
 canEdit?: boolean
 canInstallNode?: boolean
 serverId?: string
 node?: {state: string, reason?: string}
}
type Status = {enabled: boolean, canEnroll?: boolean, items?: Vps[]}
const labels = {
 awaiting_fingerprint: 'Подтвердите SSH-отпечаток',
 awaiting_access: 'Предоставьте доступ',
 queued: 'В очереди',
 active: 'Подготовка сервера',
 review: 'Требуется проверка',
 blocked: 'Подготовка остановлена',
 stopped: 'Подготовка остановлена',
 prepared_restart_pending: 'Требуется перезагрузка',
 ready: 'Готов к установке ноды',
 installing: 'Установка ноды',
 installed: 'Нода установлена',
 offline: 'Офлайн',
}
const stageLabels = {
 enroll: 'Регистрация в CONTROL',
 prepare: 'Подготовка сервера',
 reboot: 'Проверка после перезагрузки',
 node: 'Установка ноды',
 done: 'Подготовка завершена',
}
const reasons = {
 apt_repair_not_authorized: 'Подтвердите SSH-отпечаток и получите новую команду восстановления.',
 apt_repair_verification_pending: 'CONTROL уже проверяет восстановление.',
 ownership_unverified: 'Доступ к VPS не подтверждён.',
 invalid_address: 'Укажите публичный IPv4 или IPv6.',
 invalid_name: 'Проверьте название сервера.',
 invalid_port: 'Проверьте текущий и новый SSH-порты.',
 service_port_reserved: 'Этот порт зарезервирован для служебного доступа.',
 invalid_policy: 'Настройки VPS не прошли проверку CONTROL.',
 another_run: 'Для этого VPS уже есть задача с другими параметрами.',
 conflict: 'Сервер с таким именем или адресом уже зарегистрирован.',
 registration_conflict: 'Сервер с таким именем или адресом уже зарегистрирован с другими параметрами.',
 registration_limit: 'В CONTROL достигнут предел заявок на добавление VPS.',
 protected_address: 'Этот IP относится к действующей инфраструктуре.',
 existing_host: 'Сервер уже зарегистрирован.',
 identity_changed: 'SSH-отпечаток изменился. Проверьте его в консоли хостинга.',
 fingerprint_mismatch: 'Отпечаток не совпадает. Проверьте его в консоли хостинга.',
 fingerprint_already_confirmed: 'Для сервера уже подтверждён другой отпечаток.',
 ssh_host_key_unavailable: 'CONTROL пока не получил SSH-отпечаток сервера.',
 ssh_access_not_granted: 'CONTROL пока не смог войти по SSH. Выполните команду в root-консоли и проверьте доступ.',
 ssh_not_verified: 'CONTROL не смог подтвердить вход по SSH.',
 first_contact_required: 'Для проверки выполните команду в root-консоли VPS.',
 enrollment_refused: 'Регистрация в CONTROL не подтверждена.',
 previous_result_unknown: 'Результат этапа неизвестен. Обновите состояние перед повтором.',
 prepare_failed: 'Подготовка не подтверждена.',
 preparation_failed: 'Подготовка не подтверждена.',
 manual_restart_required: 'Перезагрузите VPS из консоли хостинга.',
 ssh_proof_missing: 'После подготовки не подтверждён вход по SSH.',
 guest_verification_failed: 'VPS не прошёл итоговую проверку.',
 guest_state_unexpected: 'Состояние VPS изменилось. Проверьте доступ.',
 authorization_changed: 'Доступ к этому VPS изменился.',
 rollback_verified: 'Смена порта отменена, старый SSH-порт проверен.',
 recovery_required: 'Не удалось подтвердить восстановление SSH.',
 temporary_unavailable: 'Операция временно недоступна на CONTROL.',
 panel_not_confirmed: 'Панель не подтвердила подключение ноды.',
 node_not_confirmed: 'Нода не прошла проверку подключения.',
 node_unavailable: 'Установка ноды сейчас недоступна на CONTROL.',
 prepare_first: 'Сначала завершите подготовку VPS.',
 final_health_failed: 'Нода не прошла итоговую проверку.',
 feature_disabled: 'Управление серверами пока недоступно на CONTROL.',
 invalid_operation: 'CONTROL пока не поддерживает это действие.',
}
const fingerprintPattern = /^SHA256:[A-Za-z0-9+/]{43}$/
const idPattern = /^[A-Za-z0-9._:-]{1,100}$/
const preparation = new Set(['awaiting_fingerprint', 'awaiting_access', 'queued', 'active', 'review', 'blocked', 'stopped', 'prepared_restart_pending', 'installing'])
const stepComplete = new Set(['done', 'complete', 'completed', 'passed', 'succeeded', 'success'])
const stepCurrent = new Set(['active', 'running'])
const stepFailed = new Set(['error', 'failed', 'blocked'])

function isIpLiteral(value: string) {
 if (!value.includes(':')) {
  const parts = value.split('.')
  return parts.length === 4 && parts.every(p => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)
 }
 if (!/^[\da-f:.]+$/i.test(value)) return false
 try {
  return new URL('http://[' + value + ']').hostname.startsWith('[')
 } catch {
  return false
 }
}
function address(item: Vps) {
 const switched = item.stage === 'node' || ['ready', 'installing', 'installed', 'prepared_restart_pending'].includes(item.state)
 const port = item.port ?? (switched ? item.newPort : item.currentPort)
 return port ? (item.ip.includes(':') ? '[' + item.ip + ']' : item.ip) + ':' + port : item.ip
}
function statusLabel(item: Vps) {
 return labels[item.state] || 'Состояние неизвестно'
}
function actionError(error: unknown) {
 const message = error instanceof Error ? error.message : ''
 return reasons[message] || 'CONTROL не подтвердил действие. Проверьте состояние сервера перед повтором.'
}

function VpsEditor({enabled, busy, server, save, cancel}: {
 enabled: boolean, busy: boolean, server?: Vps, save: (form: VpsForm) => void, cancel?: () => void
}) {
 const [name, setName] = useState(server?.name || '')
 const [ip, setIp] = useState(server?.ip || '')
 const [current, setCurrent] = useState(String(server?.currentPort ?? 22))
 const [target, setTarget] = useState(String(server?.newPort ?? 6187))
 const [error, setError] = useState('')
 function submit(event: React.FormEvent) {
  event.preventDefault()
  if (!enabled || busy) return
  const currentPort = Number(current)
  const newPort = Number(target)
  const trimmedIp = ip.trim()
  if (!name.trim()) return setError('Укажите название для регистрации в CONTROL.')
  if (!isIpLiteral(trimmedIp)) return setError('Укажите IPv4 или IPv6 без имени хоста и номера порта.')
  if (!/^\d{1,5}$/.test(current) || currentPort < 1 || currentPort > 65535) return setError('Текущий SSH-порт должен быть от 1 до 65535.')
  if (currentPort === 2222 || currentPort === 443) return setError('Порты 443 и 2222 зарезервированы для служб CONTROL.')
  if (!/^\d{1,5}$/.test(target) || newPort < 1024 || newPort > 65535 || newPort === 2222 || newPort === 443 || window.Device.isReservedSshPort?.(newPort) === true) {
   return setError('Укажите свободный SSH-порт от 1024 до 65535.')
  }
  setError('')
  save({name: name.trim(), ip: trimmedIp, currentPort, newPort})
 }
 return <form className="card stack serverForm" onSubmit={submit}>
  <label className="field">Название в CONTROL<input value={name} onChange={e => setName(e.target.value)} maxLength={80} required placeholder="VPS-001"/></label>
  <label className="field">IP-адрес<input autoCapitalize="none" autoCorrect="off" spellCheck={false} value={ip} onChange={e => setIp(e.target.value)} maxLength={46} required placeholder="IPv4 или IPv6"/></label>
  <div className="serverPorts">
   <label className="field">Текущий SSH-порт<input inputMode="numeric" value={current} onChange={e => setCurrent(e.target.value)} maxLength={5} required/></label>
   <label className="field">Новый SSH-порт<input inputMode="numeric" value={target} onChange={e => setTarget(e.target.value)} maxLength={5} required/></label>
  </div>
  {error && <p className="error" role="alert">{error}</p>}
  <button className="action main" disabled={!enabled || busy}>
   {busy ? 'Сохранение…' : server ? 'Сохранить параметры' : 'Добавить VPS'}
  </button>
  {cancel && <button className="action" type="button" disabled={busy} onClick={cancel}>Отмена</button>}
 </form>
}

function Access({item, disabled, reload, act}: {
 item: Vps, disabled: boolean, reload: () => void, act: (op: string, body: object) => void
}) {
 const [entered, setEntered] = useState('')
 const [copied, setCopied] = useState(false)
 useEffect(() => { setCopied(false) }, [item.bootstrapCommand])
 const repair = item.state === 'review' && item.canRepairApt === true
 const deadline = item.commandDeadline ?? 0
 const [expired, setExpired] = useState(0)
 useEffect(() => {
  if (!deadline) return
  const timer = setTimeout(() => setExpired(deadline), Math.max(0, deadline - performance.now()))
  return () => clearTimeout(timer)
 }, [deadline])
 const command = !disabled && expired !== deadline && performance.now() < deadline && item.bootstrapCommand
 const candidate = repair ? item.fingerprint : item.candidateFingerprint
 const verified = !!item.fingerprint && fingerprintPattern.test(item.fingerprint)
 const match = !!candidate && fingerprintPattern.test(candidate) && entered.trim() === candidate
 if (item.state === 'awaiting_fingerprint' || (repair && !command)) return <form className="card stack serverForm" onSubmit={e => {
  e.preventDefault()
  if (match && !disabled) {
   act('vpsConfirmFingerprint', {workflowId: item.id, fingerprint: entered.trim()})
   if (repair) setEntered('')
  }
 }}>
  <h2>{repair ? 'Получить команду восстановления' : 'Подтвердите SSH-отпечаток'}</h2>
  <p>Откройте root-консоль VPS у хостинга. Выполните команду и вставьте значение SHA256 из вывода.</p>
  <pre className="serverCommand">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</pre>
  {candidate ? <div className="stack"><small>Отпечаток, который видит CONTROL</small><code className="serverFingerprint">{candidate}</code></div>
   : <p>CONTROL ещё не получил отпечаток. Проверьте IP и доступность текущего SSH-порта.</p>}
  <label className="field">Отпечаток из консоли<input value={entered} onChange={e => setEntered(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="SHA256:…" maxLength={64} required/></label>
  {fingerprintPattern.test(entered.trim()) && candidate && !match && <p className="error" role="alert">{reasons.fingerprint_mismatch}</p>}
  <button className="action main" disabled={disabled || !match}>{repair ? 'Получить новую команду' : 'Подтвердить отпечаток'}</button>
  {!repair && <button className="small" type="button" disabled={disabled} onClick={() => act('vpsCheckAccess', {workflowId: item.id})}>
   Проверить SSH-отпечаток
  </button>}
 </form>
 return <div className="card stack serverForm">
  <h2>{repair ? 'Восстановление подготовки' : 'Предоставьте доступ'}</h2>
  {verified && <div className="stack"><small>Подтверждённый SSH-отпечаток</small><code className="serverFingerprint">{item.fingerprint}</code></div>}
  {command && verified && <>
   <p>Выполните команду в root-консоли VPS. Затем проверьте доступ, чтобы CONTROL начал подготовку.</p>
   <pre className="serverCommand">{command}</pre>
  </>}
  {verified && !disabled && !command &&
   <div className="stack"><p className="error" role="alert">CONTROL не выдал команду для доступа.</p>
    <button className="small" type="button" disabled={disabled} onClick={reload}>Запросить команду снова</button></div>}
  <div className="serverPorts">
   {command && verified && <button className="small" type="button" disabled={disabled} onClick={() => {
    if (performance.now() >= deadline) return
    window.Device.copy(command)
    setCopied(true)
   }}><Copy size={17}/>{copied ? 'Скопировано' : 'Копировать'}</button>}
   <button className="small serverEntry" type="button" disabled={disabled || !verified || (repair && !command)}
    onClick={() => act('vpsCheckAccess', {workflowId: item.id})}>Проверить доступ</button>
  </div>
 </div>
}

function Progress({item}: {item: Vps}) {
 const steps = item.steps || []
 if (!steps.length) {
  return item.stage && stageLabels[item.stage] ? <p>{stageLabels[item.stage]}</p> : null
 }
 const completed = steps.filter(s => stepComplete.has(s.state)).length
 const current = steps.find(s => stepCurrent.has(s.state))
 return <section className="card stack serverForm">
  <h2>{current?.label || 'Этапы подготовки'}</h2>
  <div className="stack">
   <progress className="serverProgress" aria-label="Завершённые этапы" value={completed} max={steps.length}/>
   <small>{completed} из {steps.length} этапов завершено</small>
  </div>
  <ol className="serverSteps">
   {steps.map(s => {
    const done = stepComplete.has(s.state)
    const running = stepCurrent.has(s.state)
    const failed = stepFailed.has(s.state)
    const Icon = done ? Check : running ? Activity : failed ? TriangleAlert : Circle
    return <li key={s.id} aria-current={running ? 'step' : undefined}>
     <Icon size={16} aria-hidden="true" className={failed ? 'error' : done || running ? 'mint' : ''}/>
     <div><b>{s.label}</b><small>{done ? 'Завершено' : running ? 'Выполняется' : failed ? 'Ошибка' : 'Ожидает'}</small>
      {s.detail && <small>{s.detail}</small>}</div>
    </li>
   })}
  </ol>
 </section>
}

function ServerDetail({item, disabled, busy, reload, act}: {
 item: Vps, disabled: boolean, busy: boolean, reload: () => void, act: (op: string, body: object) => Promise<boolean>
}) {
 const [editing, setEditing] = useState(false)
 const canEdit = item.canEdit === true && item.state === 'awaiting_fingerprint'
 useEffect(() => { if (!canEdit) setEditing(false) }, [canEdit])
 const reason = item.reason || item.node?.reason
 const repair = item.state === 'review' && item.canRepairApt === true
 const canInstall = item.state === 'ready' && item.canInstallNode === true && !!item.serverId
 const retryLabel = item.state === 'prepared_restart_pending' ? 'Проверить перезагрузку'
  : item.stage === 'node' ? 'Повторить установку ноды' : 'Возобновить подготовку'
 return <div className="stack">
  <div className="card stack serverForm">
   <div className="row serverIdentity"><b>{item.name || item.ip}</b><small>{address(item)}</small></div>
   {reason && <p className="error" role="alert">{reasons[reason] || 'CONTROL вернул код ' + reason + '.'}</p>}
   {item.rebootRequired && reason !== 'manual_restart_required' && <p>После обновления системы требуется ручная перезагрузка.</p>}
  </div>
  {canEdit && editing && <VpsEditor enabled={!disabled} busy={busy} server={item} cancel={() => setEditing(false)}
   save={async form => {
    if (await act('vpsStartWorkflow', {...form, workflowId: item.id})) setEditing(false)
   }}/>}
  {(!canEdit || !editing) && (repair || ['awaiting_fingerprint', 'awaiting_access'].includes(item.state)) &&
   <Access key={item.id + ':' + item.state + ':' + (item.candidateFingerprint || item.fingerprint || '')}
    item={item} disabled={disabled} act={act} reload={reload}/>}
  {canEdit && !editing && <button className="action" disabled={disabled} onClick={() => setEditing(true)}>Изменить параметры</button>}
  <Progress item={item}/>
  {item.retryAvailable && !repair && <button className="action" disabled={disabled} onClick={() => act('vpsRetryWorkflow', {workflowId: item.id})}>{retryLabel}</button>}
  {canInstall && <button className="action main" disabled={disabled} onClick={() => act('vpsInstallNode', {id: item.serverId})}>
    <Play size={16}/> Установить ноду
  </button>}
  <a href="#servers" className="action">К серверам</a>
 </div>
}

export function Servers({route}: {route?: string}) {
 const [snapshot, setSnapshot] = useState<Status | null>(null)
 const [loadedScope, setLoadedScope] = useState<string | null>(null)
 const [stale, setStale] = useState(true)
 const [unavailable, setUnavailable] = useState(false)
 const [busy, setBusy] = useState(false)
 const [error, setError] = useState('')
 const [search, setSearch] = useState('')
 const [filter, setFilter] = useState('all')
 const sequence = useRef(0)
 const polling = useRef(false)
 const mutation = useRef(false)
 const mounted = useRef(false)
 const latestRoute = useRef(route)
 latestRoute.current = route
 const scope = route && route !== 'new' ? route : null
 const currentSnapshot = loadedScope === scope ? snapshot : null
 const ready = !!currentSnapshot?.enabled && !stale

 async function refresh() {
  const hashRoute = location.hash.split('/')[1]
  const requestedScope = hashRoute && hashRoute !== 'new' ? hashRoute : null
  const request = ++sequence.current
  polling.current = true
  try {
   const started = performance.now()
   const next = await api('vpsWorkflowStatus', 'GET', requestedScope ? {workflowId: requestedScope} : null, 35000)
   if (typeof next?.enabled !== 'boolean' || (next.enabled && !Array.isArray(next.items))) throw new Error('invalid_reply')
   if (request !== sequence.current) return
   if (next.enabled) for (const row of next.items) {
    // Count transport time against the ticket. Legacy access commands last only until the next poll.
    const ttl = row.bootstrapTtlSeconds
    const legacy = ttl === undefined && row.state === 'awaiting_access'
    row.commandDeadline = !row.bootstrapCommand ? 0 : legacy ? started + 10000
     : Number.isFinite(ttl) && ttl > 0 ? started + Math.min(ttl, 1800) * 1000 : 0
   }
   setSnapshot(next)
   setLoadedScope(requestedScope)
   setUnavailable(false)
   setStale(false)
  } catch {
   if (request !== sequence.current) return
   setStale(true)
   setUnavailable(true)
  } finally {
   if (request === sequence.current) polling.current = false
  }
 }
 useEffect(() => {
  mounted.current = true
  const visible = () => {
   ++sequence.current
   polling.current = false
   setStale(true)
   if (!document.hidden && !mutation.current) void refresh()
  }
  const tick = () => { if (!document.hidden && !mutation.current && !polling.current) void refresh() }
  const timer = setInterval(tick, 10000)
  document.addEventListener('visibilitychange', visible)
  window.addEventListener('online', visible)
  window.addEventListener('offline', visible)
  return () => {
   mounted.current = false
   ++sequence.current
   clearInterval(timer)
   document.removeEventListener('visibilitychange', visible)
   window.removeEventListener('online', visible)
   window.removeEventListener('offline', visible)
  }
 }, [])
 useEffect(() => {
  setError('')
  setStale(true)
  if (!document.hidden && !mutation.current) void refresh()
 }, [route])

 const rows = currentSnapshot?.enabled ? currentSnapshot.items : []
 const item = route && route !== 'new' ? rows?.find(row => row.id === route) : null

 async function act(op: string, body: object) {
  if (mutation.current || !ready) return false
  mutation.current = true
  ++sequence.current
  setBusy(true)
  setStale(true)
  setError('')
  const initialRoute = latestRoute.current
  try {
   const result = await api(op, 'POST', body)
   // A registered ID is a receipt. The next status request supplies all displayed state.
   if (op === 'vpsStartWorkflow' && initialRoute === 'new' && location.hash === '#servers/new' && idPattern.test(result?.id || '')) {
    location.hash = '#servers/' + result.id
   } else if (result?.reason && initialRoute === latestRoute.current &&
              !(op === 'vpsConfirmFingerprint' && result.canRepairApt && result.bootstrapCommand) &&
              !(op === 'vpsCheckAccess' && item?.canRepairApt && result.state === 'awaiting_access' && result.reason === item.reason)) {
    setError(reasons[result.reason] || 'CONTROL вернул код ' + result.reason + '.')
    return false
   }
   return true
  } catch (failure) {
   if (initialRoute === latestRoute.current) setError(actionError(failure))
   return false
  } finally {
   mutation.current = false
   if (mounted.current && !document.hidden) await refresh()
   if (mounted.current) setBusy(false)
  }
 }

 const needle = search.trim().toLowerCase()
 const shown = rows?.filter(row => {
  const match = !needle || [row.name, row.ip, address(row)].some(value => value?.toLowerCase().includes(needle))
  const category = preparation.has(row.state) ? 'preparation' : ['ready', 'installed'].includes(row.state) ? 'ready' : row.state
  return match && (filter === 'all' || filter === category)
 })
 const heading = route === 'new' ? 'Добавить VPS' : item ? statusLabel(item) : 'Серверы'
 const canAdd = ready && currentSnapshot.canEnroll === true
 return <section className="stack serverScreen" aria-label={heading}>
  <header className="serverHeader">
   <a className="small serverBack" href={route ? '#servers' : '#home'} aria-label="Назад"><ChevronLeft size={22}/></a>
   <Server size={23} className="mint" aria-hidden="true"/>
   <h1 className="page-title">{heading}</h1>
   {!route && canAdd && <a className="small serverEntry" href="#servers/new"><Plus size={16}/> Добавить VPS</a>}
  </header>
  {unavailable && <div className="card stack">
   <p className="error" role="alert">{currentSnapshot?.enabled ? 'Связь с CONTROL потеряна. Показаны последние данные.' : 'Не удалось получить состояние серверов от CONTROL.'}</p>
   <button className="small" disabled={busy} onClick={refresh}>Обновить</button>
  </div>}
  {!currentSnapshot && !unavailable && <p role="status">Загрузка серверов…</p>}
  {currentSnapshot?.enabled === false && !stale && <div className="card stack">
   <p>{reasons.feature_disabled}</p><button className="small" onClick={refresh}>Проверить снова</button>
  </div>}
  {error && <p className="error" role="alert">{error}</p>}
  {route === 'new' && currentSnapshot?.enabled && currentSnapshot.canEnroll === true &&
   <VpsEditor enabled={canAdd} busy={busy} save={form => act('vpsStartWorkflow', form)}/>}
  {route === 'new' && ready && currentSnapshot.canEnroll !== true && <p>CONTROL пока не поддерживает добавление VPS из этой версии приложения.</p>}
  {item && <ServerDetail key={item.id} item={item} disabled={!ready || busy} busy={busy} act={act} reload={refresh}/>}
  {route && route !== 'new' && !item && ready && <p>Сервер пока отсутствует в списке CONTROL.</p>}
  {!route && currentSnapshot?.enabled && <>
   {currentSnapshot.canEnroll !== true && <small>CONTROL пока не поддерживает добавление VPS из этой версии приложения.</small>}
   <Chips value={filter} set={setFilter} list={[[ 'all','Все'],['ready','Готовые'],['preparation','Подготовка'],['offline','Офлайн']]}/>
   <label className="field serverSearch"><Search size={17} aria-hidden="true"/><input type="search" aria-label="Поиск серверов" placeholder="Поиск по названию или IP" value={search} onChange={e => setSearch(e.target.value)}/></label>
   {shown?.length ? <div className="card serverList">
    {shown.map(row => <a key={row.id} href={'#servers/' + row.id} className="serverRow">
     <Server className="mint" size={19} aria-hidden="true"/>
     <span><b>{row.name || row.ip}</b><small>{address(row)}</small><small>{statusLabel(row)}</small></span>
     <ChevronRight size={17} aria-hidden="true"/>
    </a>)}
   </div> : <p>{rows?.length ? 'По этому запросу серверы не найдены.' : 'Серверы ещё не добавлены.'}</p>}
  </>}
 </section>
}
