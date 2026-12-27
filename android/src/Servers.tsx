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
 updatedAt?: number
 events?: {at: number, label: string}[]
 mode?: string
 confirmCommand?: string
 deadline?: number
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
 awaiting_owner: 'Подтвердите новый вход',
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
 rollback_not_verified: 'CONTROL не подтвердил откат. Действующий SSH-порт неизвестен. Проверьте доступ через консоль хостинга. Повтор подготовки заблокирован.',
 unsupported_os: 'Для подготовки нужна чистая Ubuntu 24.04.',
 system_command_failed: 'Команда на VPS завершилась ошибкой. Проверьте последний этап в журнале.',
 new_ssh_unreachable: 'Проверьте, открыт ли новый TCP-порт в настройках хостинга.',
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
const hostKeyCommand = 'ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub'
// Accept one independent console result only. Never fill from the network candidate.
function consoleFingerprint(raw: string): string {
 if (raw.length > 1024) return ''
 const text = raw.trim()
 if (fingerprintPattern.test(text)) return text
 if (/[\r\n\x00-\x08\x0b-\x1f\x7f]/.test(text) || (text.match(/SHA256:/g) || []).length !== 1) return ''
 return /^256[ \t]+(SHA256:[A-Za-z0-9+/]{43})(?:[ \t]+[^\r\n]*)?[ \t]+\(ED25519\)$/.exec(text)?.[1] || ''
}
const preparation = new Set(['awaiting_owner', 'awaiting_fingerprint', 'awaiting_access', 'queued', 'active', 'review', 'blocked', 'stopped', 'prepared_restart_pending', 'installing'])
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
function blocked(item: Vps) {
 return item.reason === 'rollback_not_verified' || item.node?.reason === 'rollback_not_verified'
}
function address(item: Vps) {
 if (blocked(item) || item.state === 'awaiting_owner') return item.ip
 const switched = item.stage === 'node' || ['ready', 'installing', 'installed', 'prepared_restart_pending'].includes(item.state)
 const port = item.port ?? (switched ? item.newPort : item.currentPort)
 return port ? (item.ip.includes(':') ? '[' + item.ip + ']' : item.ip) + ':' + port : item.ip
}
function statusLabel(item: Vps) {
 if (blocked(item)) return 'Откат не подтверждён'
 if (item.mode === 'safe' && item.state === 'ready') return 'Сервер подготовлен'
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
  if ((!server || server.mode === 'safe') && currentPort !== 22) return setError('В этом режиме новый VPS должен принимать SSH на порту 22.')
  if (currentPort === 2222 || currentPort === 443) return setError('Порты 443 и 2222 зарезервированы для служб CONTROL.')
  if (!/^\d{1,5}$/.test(target) || newPort < 1024 || newPort > 65535 || newPort === 2222 || newPort === 443 || window.Device.isReservedSshPort?.(newPort) === true) {
   return setError('Укажите свободный SSH-порт от 1024 до 65535.')
  }
  setError('')
  save({name: name.trim(), ip: trimmedIp, currentPort, newPort})
 }
 return <form className="card stack serverForm" onSubmit={submit}>
  <small>Безопасная подготовка рассчитана на чистую Ubuntu 24.04 с SSH на порту 22. По умолчанию новый порт — 6187.</small>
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
 const [pasteInvalid, setPasteInvalid] = useState(false)
 const [copiedPublic, setCopiedPublic] = useState('')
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
 const independent = consoleFingerprint(entered)
 const match = !!candidate && !!independent && independent === candidate
 if (item.state === 'awaiting_fingerprint' || (repair && !command)) return <form className="card stack serverForm" onSubmit={e => {
  e.preventDefault()
  if (match && !disabled) {
   act('vpsConfirmFingerprint', {workflowId: item.id, fingerprint: independent})
   if (repair) setEntered('')
  }
 }}>
  <h2>{repair ? 'Получить команду восстановления' : 'Подтвердите SSH-отпечаток'}</h2>
  <p>В консоли VPS у хостинга выполните команду. Скопируйте строку результата целиком и вставьте в поле ниже. Выделять SHA256 отдельно не нужно.</p>
  <pre className="serverCommand">{hostKeyCommand}</pre>
  <button className="small" type="button" onClick={() => { window.Device.copy(hostKeyCommand); setCopiedPublic('command') }}>
   <Copy size={17}/>{copiedPublic === 'command' ? 'Команда проверки скопирована' : 'Копировать команду проверки'}
  </button>
  {candidate ? <div className="stack"><small>Отпечаток, который видит CONTROL</small><code className="serverFingerprint">{candidate}</code></div>
   : <p>CONTROL ещё не получил отпечаток. Проверьте IP и доступность текущего SSH-порта.</p>}
  <label className="field">Отпечаток из консоли<input value={entered} onChange={e => { setEntered(e.target.value); setPasteInvalid(false) }} onPaste={e => {
   const raw = e.clipboardData.getData('text/plain')
   if (!raw) return
   e.preventDefault()
   const parsed = consoleFingerprint(raw)
   setEntered(parsed); setPasteInvalid(!parsed)
  }} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Результат ssh-keygen или SHA256:…" maxLength={1024} required/></label>
  {pasteInvalid && <p className="error" role="alert">Вставьте одну строку результата ssh-keygen для ED25519 или сам отпечаток SHA256.</p>}
  {independent && candidate && !match && <p className="error" role="alert">{reasons.fingerprint_mismatch}</p>}
  <button className="action main" disabled={disabled || !match}>{repair ? 'Получить новую команду' : 'Подтвердить отпечаток'}</button>
  {!repair && <button className="small" type="button" disabled={disabled} onClick={() => act('vpsCheckAccess', {workflowId: item.id})}>
   Проверить SSH-отпечаток
  </button>}
 </form>
 return <div className="card stack serverForm">
  <h2>{repair ? 'Восстановление подготовки' : 'Предоставьте доступ'}</h2>
  {verified && <div className="stack"><small>Подтверждённый SSH-отпечаток</small><button type="button" className="small serverFingerprint" aria-label="Копировать подтверждённый отпечаток" onClick={() => { if (item.fingerprint) { window.Device.copy(item.fingerprint); setCopiedPublic('fingerprint') } }}>
    <code className="serverFingerprint">{item.fingerprint}</code><Copy size={17}/>
   </button>{copiedPublic === 'fingerprint' && <small role="status">Отпечаток скопирован</small>}</div>}
  {command && verified && <>
   {item.mode === 'safe' ? <>
    <p>Убедитесь, что вход по SSH на порт 22 работает стабильно, консоль хостинга доступна, а провайдер разрешает TCP на порту {item.newPort}.</p>
    <p>Выполните команду в SSH-сеансе на порту 22 или в консоли хостинга. После установки нажмите «Подготовить сервер».</p>
    <small>Способ входа сохранится. Оставьте первый сеанс открытым, пока не подтвердите вход через новый порт в отдельном сеансе.</small>
   </> : <p>Выполните команду в root-консоли VPS. Затем проверьте доступ, чтобы CONTROL начал подготовку.</p>}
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
    onClick={() => act('vpsCheckAccess', {workflowId: item.id})}>{item.mode === 'safe' ? 'Подготовить сервер' : 'Проверить доступ'}</button>
  </div>
 </div>
}

function Progress({item, stale}: {item: Vps, stale: boolean}) {
 const paused = stale || blocked(item) || ['review','stopped','blocked'].includes(item.state) || item.steps?.some(step => stepFailed.has(step.state))
 const steps = item.steps || []
 if (!steps.length) {
  return item.stage && stageLabels[item.stage] ? <p>{stageLabels[item.stage]}</p> : null
 }
 const completed = steps.filter(s => stepComplete.has(s.state)).length
 const current = !paused && steps.find(s => stepCurrent.has(s.state))
 return <section className="card stack serverForm">
  <h2>{current?.label || 'Этапы подготовки'}</h2>
  <div className="stack">
   <progress className="serverProgress" aria-label="Завершённые этапы" value={completed} max={steps.length}/>
   <small>{completed} из {steps.length} этапов завершено</small>
  </div>
  <ol className="serverSteps">
   {steps.map(s => {
    const done = stepComplete.has(s.state)
    const running = !paused && stepCurrent.has(s.state)
    const failed = stepFailed.has(s.state)
    const Icon = done ? Check : running ? Activity : failed ? TriangleAlert : Circle
    return <li key={s.id} aria-current={running ? 'step' : undefined}>
     <Icon size={16} aria-hidden="true" className={failed ? 'error' : done || running ? 'mint' : ''}/>
     <div><b>{s.label}</b><small>{done ? 'Завершено' : running ? 'Выполняется' : failed ? 'Ошибка' : stepCurrent.has(s.state) ? 'Не подтверждено' : 'Ожидает'}</small>
      {s.detail && <small>{s.detail}</small>}</div>
    </li>
   })}
  </ol>
 </section>
}

function timestamp(sec?: number) {
 return sec && Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toLocaleString('ru-RU') : 'нет данных'
}
function age(sec?: number) {
 if (!sec || sec < 0 || !Number.isFinite(sec)) return 'время неизвестно'
 const diff = Math.floor(Date.now()/1000 - sec)
 if (diff < 0) return timestamp(sec)
 if (diff < 60) return 'менее минуты назад'
 if (diff < 3600) return Math.floor(diff / 60) + ' мин назад'
 return diff < 86400 ? Math.floor(diff / 3600) + ' ч назад' : timestamp(sec)
}
function OwnerCheck({item, disabled}: {item: Vps, disabled: boolean}) {
 const [copied, setCopied] = useState(false)
 const [now, setNow] = useState(Date.now)
 useEffect(() => {
  const timer = setInterval(() => setNow(Date.now()), 1000)
  return () => clearInterval(timer)
 }, [])
 const deadline = (item.deadline || 0) * 1000
 const command = !disabled && Number.isFinite(deadline) && now < deadline && item.confirmCommand === 'sudo /usr/bin/env SSH_CONNECTION="$SSH_CONNECTION" /usr/bin/python3 -I -S -B /usr/local/libexec/phantom-vps-enrollment/guest.pyz confirm' ? item.confirmCommand : ''
 return <section className="card stack serverForm">
  <h2>SSH на порту {item.newPort}</h2>
  {command ? <>
   <p>Старый порт {item.currentPort} закроется только после подтверждения. Не закрывайте первый сеанс.</p>
   <p>Откройте второй SSH-сеанс на порту {item.newPort} со своим обычным логином и ключом или паролем. В этом новом сеансе выполните скопированную команду. Не вводите пароль в приложение.</p>
   <pre className="serverCommand">{command}</pre>
   <button className="small" onClick={() => {
    if (Date.now() >= deadline) return
    window.Device.copy(command)
    setCopied(true)
   }}><Copy size={17}/>{copied ? 'Скопировано' : 'Копировать'}</button>
  </> : <p>Подтверждение сейчас недоступно. Обновите состояние сервера.</p>}
  <small>Срок подтверждения до {timestamp(item.deadline)} по времени телефона.</small>
 </section>
}

function Diagnosis({item}: {item: Vps}) {
 const reason = item.reason || item.node?.reason || ''
 const hint = reason === 'safe_rolled_back' ? 'Переход отменён. CONTROL подтвердил откат на прежний SSH-порт.'
  : Object.hasOwn(reasons, reason) ? reasons[reason] : 'Проверьте журнал этапов и доступность VPS через консоль хостинга.'
 return <p className="error" role="alert">{hint}</p>
}

function ServerDetail({item, disabled, busy, reload, act}: {
 item: Vps, disabled: boolean, busy: boolean, reload: () => void, act: (op: string, body: object) => Promise<boolean>
}) {
 const [editing, setEditing] = useState(false)
 const canEdit = item.canEdit === true && item.state === 'awaiting_fingerprint'
 useEffect(() => { if (!canEdit) setEditing(false) }, [canEdit])
 const reason = item.reason || item.node?.reason
 const repair = item.state === 'review' && item.canRepairApt === true
 const canInstall = item.mode !== 'safe' && !blocked(item) && item.state === 'ready' && item.canInstallNode === true && !!item.serverId
 const retryLabel = item.state === 'prepared_restart_pending' ? 'Проверить перезагрузку'
  : item.stage === 'node' ? 'Повторить установку ноды' : 'Возобновить подготовку'
 return <div className="stack">
  <div className="card stack serverForm">
   <div className="row serverIdentity"><b>{item.name || item.ip}</b><small>{address(item)}</small></div>
   <small>Статус VPS обновлён в CONTROL — {age(item.updatedAt)}</small>
   {reason && <Diagnosis item={item}/>}
   {!disabled && !reason && item.mode === 'safe' && item.state === 'ready' &&
    <p>UFW закрыл порт 22. Для входа с телефона используйте SSH на порту {item.newPort}. Способ авторизации сохранён.</p>}
   {item.rebootRequired && reason !== 'manual_restart_required' && <p>После обновления системы требуется ручная перезагрузка.</p>}
  </div>
  {canEdit && editing && <VpsEditor enabled={!disabled} busy={busy} server={item} cancel={() => setEditing(false)}
   save={async form => {
    if (await act('vpsStartWorkflow', {...form, workflowId: item.id})) setEditing(false)
   }}/>}
  {!blocked(item) && (!canEdit || !editing) && (repair || ['awaiting_fingerprint', 'awaiting_access'].includes(item.state)) &&
   <Access key={item.id + ':' + item.state + ':' + (item.candidateFingerprint || item.fingerprint || '')}
    item={item} disabled={disabled} act={act} reload={reload}/>}
  {canEdit && !editing && <button className="action" disabled={disabled} onClick={() => setEditing(true)}>Изменить параметры</button>}
  {!blocked(item) && item.mode === 'safe' && item.state === 'awaiting_owner' &&
   <OwnerCheck key={item.deadline} item={item} disabled={disabled}/>}
  <Progress item={item} stale={disabled}/>
  {Array.isArray(item.events) && item.events.length > 0 && <section className="card stack serverForm">
   <h2>Журнал событий</h2>
   <ol className="serverEvents">{item.events.map((event,i) =>
    <li key={i}><small>{timestamp(event.at)}</small>{event.label}</li>)}</ol>
  </section>}
  {!blocked(item) && item.retryAvailable && !repair && <button className="action" disabled={disabled} onClick={() => act('vpsRetryWorkflow', {workflowId: item.id})}>{retryLabel}</button>}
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
 const [unavailable, setUnavailable] = useState('')
 const [received, setReceived] = useState(0)
 const [loading, setLoading] = useState(false)
 const [busy, setBusy] = useState(false)
 const [error, setError] = useState('')
 const [search, setSearch] = useState('')
 const [filter, setFilter] = useState('all')
 const sequence = useRef(0)
 const polling = useRef(false)
 const inFlightScope = useRef<string | null>(null)
 const interruptedMutation = useRef(false)
 const mutation = useRef(false)
 const mounted = useRef(false)
 const latestRoute = useRef(route)
 latestRoute.current = route
 const scope = route && route !== 'new' ? route : null
 const currentSnapshot = loadedScope === scope ? snapshot : null
 const offline = navigator.onLine === false
 const ready = !!currentSnapshot?.enabled && !stale && !offline
 function invalidate() {
  ++sequence.current
  polling.current = false
  setLoading(false)
  setStale(true)
 }

 async function refresh() {
  if (!mounted.current || navigator.onLine === false || document.hidden) return
  // A read can reconcile an interrupted write; it never replays the write.
  if (mutation.current && !interruptedMutation.current) return
  const hashRoute = location.hash.split('/')[1]
  const requestedScope = hashRoute && hashRoute !== 'new' ? hashRoute : null
  if (polling.current && requestedScope === inFlightScope.current) return
  inFlightScope.current = requestedScope
  const request = ++sequence.current
  polling.current = true
  setLoading(true)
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
   setUnavailable('')
   setReceived(Date.now()/1000)
   setStale(false)
  } catch (failure) {
   if (request !== sequence.current) return
   setStale(true)
   const code = failure instanceof Error ? failure.message : ''
   setUnavailable(code === 'invalid_reply' ? 'CONTROL вернул некорректный ответ.' :
    code === 'offline' || !navigator.onLine ? 'Связь с CONTROL потеряна. Проверьте подключение.' :
    code.startsWith('Время ожидания') ? 'CONTROL не ответил вовремя.' : 'Не удалось получить состояние серверов от CONTROL.')
  } finally {
   if (request === sequence.current) { polling.current = false; setLoading(false) }
  }
 }
 useEffect(() => {
  mounted.current = true
  let timer: ReturnType<typeof setInterval> | undefined
  let mode: 'offline' | 'hidden' | 'visible' | undefined
  const lifecycle = () => {
   const next = navigator.onLine === false ? 'offline' : document.hidden ? 'hidden' : 'visible'
   if (mode === next) return
   mode = next
   if (timer !== undefined) { clearInterval(timer); timer = undefined }
   invalidate()
   if (next === 'offline') {
    if (mutation.current) interruptedMutation.current = true
    setUnavailable('Нет связи с CONTROL.')
   }
   if (next === 'visible') {
    void refresh()
    timer = setInterval(() => { void refresh() }, 10000)
   }
  }
  document.addEventListener('visibilitychange', lifecycle)
  window.addEventListener('online', lifecycle)
  window.addEventListener('offline', lifecycle)
  lifecycle()
  return () => {
   mounted.current = false
   ++sequence.current
   polling.current = false
   if (timer !== undefined) clearInterval(timer)
   document.removeEventListener('visibilitychange', lifecycle)
   window.removeEventListener('online', lifecycle)
   window.removeEventListener('offline', lifecycle)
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
  if (mutation.current || !ready || navigator.onLine === false) return false
  mutation.current = true
  interruptedMutation.current = false
  invalidate()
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
   interruptedMutation.current = false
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
  <div className="row serverIdentity">
   <small>{currentSnapshot ? 'Последний ответ CONTROL — ' + timestamp(received) : 'Ожидание ответа CONTROL'}</small>
   <button className="small" disabled={busy || loading || offline} onClick={refresh}>{loading ? 'Обновление…' : 'Обновить'}</button>
  </div>
  {unavailable && <p className="error" role="alert">{unavailable} {currentSnapshot && 'Показаны последние данные.'}</p>}
  {currentSnapshot?.enabled === false && !stale && <p>{reasons.feature_disabled}</p>}
  {error && <p className="error" role="alert">{error}</p>}
  {route === 'new' && currentSnapshot?.enabled && currentSnapshot.canEnroll === true &&
   <VpsEditor enabled={canAdd} busy={busy} save={form => act('vpsStartWorkflow', {...form, mode:'safe'})}/>}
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
     <span><b>{row.name || row.ip}</b><small>{address(row)}</small><small>{statusLabel(row)}</small><small>Статус VPS — {age(row.updatedAt)}</small></span>
     <ChevronRight size={17} aria-hidden="true"/>
    </a>)}
   </div> : <p>{rows?.length ? 'По этому запросу серверы не найдены.' : 'Серверы ещё не добавлены.'}</p>}
  </>}
 </section>
}
