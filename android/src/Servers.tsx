import React, {useEffect, useRef, useState} from 'react'
import {Activity, Check, ChevronLeft, ChevronRight, Circle, Copy, Globe, Play, Plus, RefreshCw, Search, Server, TriangleAlert} from 'lucide-react'
import {api,readFresh} from './request'
import {SectionHelp} from './Health'
import {RepairAction,RepairSummary,CollectorPilotPanel} from './Operations'
import {armArchive,loadArchive,resolveArchive} from './archivePending.mjs'
import {inspectRegistration,inspectServerPassport,inspectServiceStop,passportElapsed,passportRemaining} from './serverInventory.mjs'
import {normalizeControlRoster,controlRosterProblem,controlObservation,controlServerPresentation,controlArchiveRequest,recordPresentation,matchesSearch,archiveReceipt,archiveRequest,archivedRows,archiveReadback,controlRegisterTarget,controlRegisterAvailability,controlDetachTarget,controlPreflightRegisterTarget,controlPreflightDetachTarget,controlOwnedAliasSuffix,controlOwnedAlias,controlOnDemandPlanRequest,controlPlanRequest,normalizeControlPlan,controlCommitRequest,normalizeControlPending,normalizeControlOutcome,controlStatusRequest,controlRosterReadback,safePreflightPendingDisposition,clearScopedSafePendingBanner,normalizeControlCountryPrefs,controlCountryTagChange,controlCountryFlag,controlCountryPresentation,preparedCountryTagId} from './serverInventory.mjs'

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
 node?: {state: string, reason?: string, uuid?: string}
 nodeUuid?: string
 linked?: boolean
 linkedActive?: boolean
 archived?: boolean
 archiveConflict?: boolean
 canArchiveEnrollment?: boolean
 archiveRevision?: string
 archiveProofHash?: string
 archiveProofExpiresAt?: number
 countryCode?: string
 countrySource?: string
 countryDataVersion?: string
 countryTagId?: string
}
type ArchivedVps=Vps & {archived:boolean,recordRetained:boolean,archivedAt:number,archiveRevision:string}
type Status = {enabled: boolean, canEnroll?: boolean, canArchiveEnrollment?: boolean, items?: Vps[], archivedItems?: ArchivedVps[]}
type PendingArchive={id:string,tag:string,expiresAt:number,row:Vps|null,expectedRevision:string,attemptedAt:number,settled:boolean,receipt:{workflowId:string,archiveRevision:string}|null}

// Compare the immutable native identity and all common ready-row fields from
// CONTROL's list/detail projection. Detail-only events/steps are not identity.
function sameArchiveIdentity(a:Vps,b:Vps){
 return a.id===b.id&&a.name===b.name&&a.ip===b.ip&&a.currentPort===b.currentPort&&
  a.newPort===b.newPort&&a.port===b.port&&a.updatedAt===b.updatedAt&&a.mode===b.mode&&
  a.state===b.state&&a.stage===b.stage&&a.reason===b.reason&&a.rebootRequired===b.rebootRequired&&
  a.fingerprint===b.fingerprint&&a.candidateFingerprint===b.candidateFingerprint&&a.serverId===b.serverId&&
  a.linked===b.linked&&a.linkedActive===b.linkedActive&&a.nodeUuid===b.nodeUuid&&
  a.node?.uuid===b.node?.uuid&&a.node?.state===b.node?.state&&a.node?.reason===b.node?.reason
}
function archiveVisibleRows(rows:Vps[]|undefined,pending:Map<string,PendingArchive>){
 return [...(Array.isArray(rows)?rows:[]).filter(row=>!pending.get(row.id)?.row),...Array.from(pending.values(),value=>value.row).filter((row):row is Vps=>!!row)]
}
function archiveConflictClear(row:Vps){
 return row.archiveConflict===undefined||row.archiveConflict===false
}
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
 const recorded=recordPresentation(item,Math.floor(Date.now()/1000)).status
 if(recorded)return recorded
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
   {busy ? 'Сохранение…' : server ? 'Сохранить параметры' : 'Начать подготовку'}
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

function ServerDetail({item, disabled, busy, reload, act, archiveAllowed, archive, registerAllowed, register, registerState, registerReason}: {
 item: Vps, disabled: boolean, busy: boolean, reload: () => void, act: (op: string, body: object) => Promise<boolean>,
 archiveAllowed:boolean, archive:()=>Promise<void>, registerAllowed:boolean, register:()=>void, registerState:string, registerReason:string
}) {
 const [editing, setEditing] = useState(false)
 const [confirmArchive,setConfirmArchive]=useState(false)
 const [detailCountryPrefs]=useState<ControlCountryPrefs|null>(readControlCountryPrefs)
 const [detailCopy,setDetailCopy]=useState('')
 const tagId=preparedCountryTagId(item)
 const detailCountry=controlCountryPresentation(item,tagId?detailCountryPrefs?.tags[tagId]:undefined)
 const detailFlag=controlCountryFlag(detailCountry.code)
 useEffect(()=>{if(!detailCopy)return;const t=setTimeout(()=>setDetailCopy(''),1500);return ()=>clearTimeout(t)},[detailCopy])
 function copyDetailIp(){
  try{window.Device.copy(item.ip);setDetailCopy('IP скопирован')}
  catch{setDetailCopy('Не удалось скопировать IP')}
 }
 useEffect(()=>{setConfirmArchive(false)},[archiveAllowed,item.id,item.archiveRevision])
 const canEdit = item.canEdit === true && item.state === 'awaiting_fingerprint'
 useEffect(() => { if (!canEdit) setEditing(false) }, [canEdit])
 const reason = item.reason || item.node?.reason
 const safePending=safePreflightPendingDisposition('vpsCheckAccess',{workflowId:item.id},item,item.id,item)?.accepted===true
 const repair = item.state === 'review' && item.canRepairApt === true
 const canInstall = item.mode !== 'safe' && !blocked(item) && item.state === 'ready' && item.canInstallNode === true && !!item.serverId
 const retryLabel = item.state === 'prepared_restart_pending' ? 'Проверить перезагрузку'
  : item.stage === 'node' ? 'Повторить установку ноды' : 'Возобновить подготовку'
 return <div className="stack">
  <div className="card stack serverForm">
   <div className="row serverIdentity preparedDetailIdentity">
    <span className="controlCountryButton" aria-label={detailCountry.code?controlCountryName(detailCountry.code)+' · '+countrySourceLabel(detailCountry):'Страна автоматически не определена'}>
     {detailFlag?<span className="controlCountryFlag" aria-hidden="true">{detailFlag}</span>:<Globe size={21} aria-hidden="true"/>}</span>
    <div className="controlServerIdentity"><b>{item.name||item.ip}</b><small>{address(item)}</small>
     {detailCountry.code&&<small>{controlCountryName(detailCountry.code)} · {countrySourceLabel(detailCountry)}</small>}</div>
    <button type="button" className="controlCopy" aria-label={'Копировать IP '+(item.name||item.ip)} onClick={copyDetailIp}>
     {detailCopy==='IP скопирован'?<Check size={18}/>:<Copy size={18}/>}</button>
   </div>
   <span className="controlSrOnly" role="status">{detailCopy}</span>
   <small>{recordPresentation(item,Math.floor(Date.now()/1000)).record} · {timestamp(recordPresentation(item,Math.floor(Date.now()/1000)).at??undefined)} · доступность VPS не проверяется этой записью</small>
   {reason && !safePending && <Diagnosis item={item}/>}
   {!disabled && !reason && item.mode === 'safe' && item.state === 'ready' &&
    <p>По записи подготовки UFW закрыл порт 22, последний настроенный SSH-порт — {item.newPort}. Это не подтверждает текущую доступность VPS.</p>}
   {item.rebootRequired && reason !== 'manual_restart_required' && <p>После обновления системы требуется ручная перезагрузка.</p>}
   {item.mode==='safe'&&item.state==='ready'&&<section className="readyRegistration" aria-label="Регистрация CONTROL">
    {registerState==='registered'?<small role="status">Этот IP уже зарегистрирован в CONTROL.</small>:<>
     <button type="button" className="action" disabled={!registerAllowed||disabled||busy} onClick={register}>
      Зарегистрировать в CONTROL</button>
     {registerAllowed&&registerState==='plan_ready'&&<small>Сначала проверка и точный план, затем подтверждение регистрации.</small>}
     {!registerAllowed&&<small role="status">{registerReason||'CONTROL не подтвердил разрешение на регистрацию этой записи.'}</small>}
    </>}
   </section>}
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
   {archiveAllowed&&<section className="serverRecordActions" aria-label="Действия с записью подготовки">
    {confirmArchive?<><small>Запись исчезнет из списка подготовки. Сам VPS у хостинга, нода в панели и DNS не изменяются.</small>
     <div className="row"><button type="button" className="small" disabled={disabled||busy} onClick={archive}>Архивировать подготовку</button><button type="button" className="small" disabled={busy} onClick={()=>setConfirmArchive(false)}>Отмена</button></div></>:
     <button type="button" className="small" disabled={disabled||busy} onClick={()=>setConfirmArchive(true)}>Архивировать подготовку</button>}
   </section>}
  <a href="#servers" className="action">К серверам</a>
 </div>
}

// Authoritative CONTROL SSH registry, separate from preparation history.
// A failed, incomplete, expired or unsupported reply never falls back to panel nodes.
function useControlRoster(){
 const [raw,setRaw]=useState<ReturnType<typeof normalizeControlRoster>>(null)
 const [phase,setPhase]=useState('loading')
 const [loading,setLoading]=useState(false)
 const reload=useRef(()=>{})
 const adopt=useRef<(reply:unknown)=>ReturnType<typeof normalizeControlRoster>>(()=>null)
 useEffect(()=>{
  let alive=true,pending=false,rerun=false,generation=0,last=0,mode=''
  let expiry:ReturnType<typeof setTimeout>|undefined
  const visible=()=>navigator.onLine!==false&&!document.hidden
  const clearExpiry=()=>{if(expiry!==undefined){clearTimeout(expiry);expiry=undefined}}
  const unavailable=(why:string)=>{clearExpiry();setRaw(null);setPhase(why)}
  const publish=(reply:unknown)=>{
   const now=Math.floor(Date.now()/1000),inventory=normalizeControlRoster(reply,now)
   last=performance.now()
   if(!inventory){unavailable(controlRosterProblem(reply,now));return null}
   clearExpiry();setRaw(inventory);setPhase('ready')
   const deadline=Math.min(inventory.expiresAt,inventory.capabilityExpiresAt??inventory.expiresAt,inventory.registrationAvailability?.expiresAt??inventory.expiresAt)
   expiry=setTimeout(()=>{
    if(!alive)return
    const still=normalizeControlRoster(inventory,Math.floor(Date.now()/1000))
    if(still){setRaw(still);setPhase('ready')}else unavailable('stale')
    if(visible())void load(true)
   },Math.max(0,deadline*1000-Date.now()))
   return inventory
  }
  adopt.current=reply=>{if(!alive||!visible())return null;++generation;rerun=false;return publish(reply)}
  async function load(force=false){
   if(!alive||!visible())return
   if(pending){if(force)rerun=true;return}
   if(!force&&last&&performance.now()-last<60000)return
   pending=true;const ticket=++generation
   setLoading(true)
   try{
    const reply=force?await readFresh('controlServerRoster',null,35000):await api('controlServerRoster','GET',null,35000)
    if(!alive||ticket!==generation||!visible())return
    publish(reply)
   }catch{
    if(alive&&ticket===generation){last=performance.now();unavailable('unavailable')}
   }finally{
    pending=false
    if(alive){setLoading(false);if(rerun&&visible()){rerun=false;void load(true)}}
   }
  }
  reload.current=()=>{void load(true)}
  const lifecycle=()=>{
   const next=navigator.onLine===false?'offline':document.hidden?'hidden':'visible'
   if(next===mode)return
   mode=next
   if(next!=='visible'){++generation;unavailable(next==='offline'?'offline':'stale');if(pending)rerun=true}
   else void load(true)
  }
  lifecycle()
  const timer=setInterval(()=>void load(),60000)
  document.addEventListener('visibilitychange',lifecycle)
  window.addEventListener('online',lifecycle);window.addEventListener('offline',lifecycle)
  return ()=>{alive=false;++generation;clearExpiry();clearInterval(timer);document.removeEventListener('visibilitychange',lifecycle);window.removeEventListener('online',lifecycle);window.removeEventListener('offline',lifecycle);reload.current=()=>{};adopt.current=()=>null}
 },[])
 const roster=normalizeControlRoster(raw,Math.floor(Date.now()/1000))
 return {raw:roster,phase:raw&&!roster?'stale':phase,loading,refresh:()=>reload.current(),accept:(reply:unknown)=>adopt.current(reply)}
}
const controlProblems={
 loading:'Загружаем реестр CONTROL…',
 unavailable:'Реестр CONTROL пока недоступен.',
 incomplete:'Неполный реестр CONTROL. Обновите список.',
 stale:'Данные реестра устарели. Обновите список.',
 invalid:'Не удалось подтвердить реестр CONTROL.',
 offline:'Нет связи с CONTROL.',
}
function observationText(row){
 const observation=controlObservation(row)
 return observation.label+(observation.at?' · '+timestamp(observation.at):'')
}
type ControlRead=ReturnType<typeof useControlRoster>
type ControlCountryPrefs=NonNullable<ReturnType<typeof normalizeControlCountryPrefs>>
const commonControlCountries=['NL','PL','DE','FI','SE','RU','FR','GB','US','CH','NO','DK','TR','CA','SG','JP']
function controlCountryName(code:string){
 if(!code)return ''
 try{return new Intl.DisplayNames(['ru'],{type:'region'}).of(code)||code}catch{return code}
}
function readControlCountryPrefs():ControlCountryPrefs|null{
 try{
  const raw=window.Device?.controlCountryTags?.()
  return typeof raw==='string'&&raw?normalizeControlCountryPrefs(JSON.parse(raw)):null
 }catch{return null}
}
function registrationHoldText(reason:unknown){
 const messages:Record<string,string>={
  AUTHORITY_EXPIRED:'Разрешение владельца на управление этим сервером недоступно.',
  PREP_NOT_READY:'Подготовка этого VPS ещё не подтверждена.',
  WORKER_BUSY:'CONTROL выполняет другое действие с сервером.',
  FENCE_CONFLICT:'Есть незавершённое или конфликтующее действие с этим IP.',
  DEPENDENCY_DRIFT:'Изменились зависимости CONTROL. Требуется проверка.',
  ROOT_PROOF_INVALID:'CONTROL не подтвердил точные условия операции.',
  PIN_OR_SSH_CHECK_FAILED:'CONTROL не подтвердил SSH-доступ и отпечаток сервера.',
  TRANSPORT_UNAVAILABLE:'Служба управления CONTROL недоступна.',
  STALE_PLAN:'План устарел. Получите новый план и подтвердите его.',
  UNAVAILABLE:'CONTROL не подтвердил возможность действия.'
 }
 return typeof reason==='string'&&Object.hasOwn(messages,reason)?messages[reason]:''
}

function countrySourceLabel(country:ReturnType<typeof controlCountryPresentation>){
 return country.source==='owner'?'отметка владельца':country.source==='panel_endpoint'?'по адресу ноды':
  country.source==='dbip_lite'?'по IP · DB-IP':'страна неизвестна'
}
function automaticCountryLabel(row){
 const auto=controlCountryPresentation(row)
 return auto.code?'Автоматически · '+controlCountryName(auto.code):'Автоматически · не определена'
}

const passportOS={linux:'Linux',debian:'Debian',ubuntu:'Ubuntu',alpine:'Alpine Linux',freebsd:'FreeBSD',windows:'Windows',other:'Другая ОС'}
const passportNames={control:'Управление',monitor:'Мониторинг',panel:'Панель',shop:'Магазин',vpn:'VPN',auxiliary:'Вспомогательная',
 gateway:'Шлюз',backup:'Резервные копии',dns:'DNS',proxy:'Прокси',database:'База данных',web:'Веб-сервер',bot:'Бот',agent:'Агент'}
const passportErrors={busy:'Другая сверка характеристик ещё выполняется. Повторите позже.',unavailable:'Характеристики пока недоступны.',conflict:'Реестр изменился. Обновите список.',
 stale:'Срок проверки истёк. Повторите сверку.',invalid_data:'Сведения о сервере не подтверждены.'}
function passportSize(bytes){
 if(bytes===null)return 'Нет данных'
 const n=bytes>=2**40?4:bytes>=2**30?3:bytes>=2**20?2:bytes>=1024?1:0
 return (bytes/1024**n).toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+['Б','КиБ','МиБ','ГиБ','ТиБ'][n]
}
function SurveyFacts({item:r}){
 const names=list=>list===null?'Не проверены':list.length?list.map(k=>passportNames[k]).join(', '):'Не обнаружены'
 const vpn=r.roles.find(role=>role.purpose==='vpn')
 return <>
  <div className="row"><small>Назначение</small><b>{r.roles.map(v=>passportNames[v.purpose]).join(', ')||'Не подтверждено'}</b></div>
  {vpn&&<small>{vpn.activeVpn===null?'Активность VPN · неизвестна':vpn.activeVpn?'Роль VPN назначена в панели':'Роль VPN неактивна в панели'}</small>}
  {r.surveyedAt===null?<small>Сервер пока не обследован.</small>:<>
   <small>Обследование · {timestamp(r.surveyedAt)}</small>
   <div className="row"><small>Система</small><b>{r.os?passportOS[r.os]+(r.version?' '+r.version:' · версия неизвестна'):'Нет данных'}</b></div>
   <div className="row"><small>Процессор</small><b>{r.cpu==='other'?'Другая архитектура':r.cpu||'Нет данных'} · ядер {r.cores??'неизвестно'}</b></div>
   <div className="row"><small>Оперативная память</small><b>{passportSize(r.ramBytes)}</b></div>
   <div className="row"><small>Диск</small><b>{passportSize(r.diskBytes)}</b></div>
   <div className="row"><small>Свободно</small><b>{passportSize(r.diskFreeBytes)}</b></div>
   <small>Службы · {names(r.services)}</small>
   <small>Контейнеры · {names(r.containers)}</small>
   <small>Наличие службы не подтверждает её исправность.</small>
  </>}
 </>
}
// A manual check belongs to the currently open card and owner session only.
function usePassportEvidence(expired){
 const [snapshot,setSnapshot]=useState(null)
 const active=useRef(null)
 const timer=useRef(null)
 const clear=()=>{active.current=null;clearTimeout(timer.current)}
 const reset=()=>{clear();setSnapshot(null)}
 useEffect(()=>{
  const events=['pagehide','offline','entryLockChanged','hashchange']
  document.addEventListener('visibilitychange',reset)
  for(const name of events)window.addEventListener(name,reset)
  return ()=>{
   clear()
   document.removeEventListener('visibilitychange',reset)
   for(const name of events)window.removeEventListener(name,reset)
  }
 },[])
 function begin(progress){
  clear()
  const ticket={start:Date.now(),tick:performance.now(),route:location.hash}
  active.current=ticket
  setSnapshot(progress)
  return ticket
 }
 const current=ticket=>active.current===ticket&&location.hash===ticket.route&&!document.hidden&&navigator.onLine!==false
 function finish(ticket,value){
  if(active.current!==ticket)return
  if(!current(ticket)){reset();return}
  active.current=null
  if(!value.expiresAt){setSnapshot(value);return}
  const check=()=>{
   const left=passportRemaining(ticket,value.expiresAt,Date.now(),performance.now())
   if(!left){setSnapshot(expired);return}
   timer.current=setTimeout(check,Math.min(1000,Math.ceil(left)))
  }
  setSnapshot({...value,ticket})
  check()
 }
 // A late timer must not allow a rerender to re-publish expired facts.
 const view=snapshot?.expiresAt&&!passportRemaining(snapshot.ticket,snapshot.expiresAt,Date.now(),performance.now())?
  expired:snapshot
 return {view,active,begin,current,finish,reset}
}
function CheckStoppedService({view:survey,roster,rowId,disabled}){
 const {view:result,active,begin,current,finish}=usePassportEvidence({message:'Проверка устарела. Сверьте состояние повторно.'})
 const selected=roster.items.find(x=>x.id===rowId)
 if(selected?.managementAdmission!=='allowed'||selected.routeKind!=='direct'||survey.item?.roles?.length!==1||
    survey.item.roles[0].purpose!=='vpn'||survey.item.roles[0].activeVpn!==true)return null
 async function verifyStop(){
  if(disabled||document.hidden||navigator.onLine===false||active.current||
     !passportRemaining(survey.ticket,survey.expiresAt,Date.now(),performance.now()))return
  const ticket=begin({busy:true,message:'Сверяем остановку по данным мониторинга…'})
  try{
   const raw=await readFresh('serviceRepairAvailability',null,16000,()=>current(ticket))
   if(active.current!==ticket)return
   const proof=inspectServiceStop(raw,survey,roster,rowId,Math.floor(Date.now()/1000))
   if(!proof||passportElapsed(ticket,Date.now(),performance.now())>=16000||
      !passportRemaining(survey.ticket,survey.expiresAt,Date.now(),performance.now()))throw Error()
   finish(ticket,proof)
  }catch{finish(ticket,{message:'Нет свежего подтверждения для этой ноды.'})}
 }
 return <>
  <button type="button" className="small" disabled={disabled||result?.busy||navigator.onLine===false} onClick={verifyStop}>Проверить остановку VPN</button>
  {result&&<small role="status">{result.message}</small>}
  {result?.first&&<small>Наблюдения · {timestamp(result.first)} и {timestamp(result.second)}</small>}
  {result?.first&&survey.item?.surveyedAt&&survey.item.containers?.includes('vpn')&&
    <RepairAction disabled={disabled} rowId={rowId} revision={roster.sourceRevision} passport={survey.checkedAt}
     valid={()=>!active.current&&!!passportRemaining(result.ticket,result.expiresAt,Date.now(),performance.now())&&
       !!passportRemaining(survey.ticket,survey.expiresAt,Date.now(),performance.now())}/>}

 </>
}

function ServerSurvey({rowId,roster,disabled}){
 const {view,active,begin,finish}=usePassportEvidence({reason:'stale'})
 async function read(){
  if(disabled||active.current||document.hidden||navigator.onLine===false)return
  const ticket=begin({status:'reading'})
  try{
   const reply=await readFresh('serverPassports',null,16000)
   if(active.current!==ticket)return
   const value=inspectServerPassport(reply,roster,rowId,Math.floor(Date.now()/1000))
   if(!value||passportElapsed(ticket,Date.now(),performance.now())>=16000){finish(ticket,{reason:'invalid_data'});return}
   finish(ticket,value)
  }catch(error){finish(ticket,{reason:error?.code==='READ_BUSY'?'busy':'unavailable'})}
 }
 const busy=view?.status==='reading'
 const message=busy?'Сверяем характеристики…':!view?'':!view.item?passportErrors[view.reason]:
  (view.status==='partial'?'Сведения неполные. ':'')+'Сводка от '+timestamp(view.checkedAt)
 return <div className="stack" aria-label="Характеристики сервера" role="group">
  <button type="button" className="small" disabled={disabled||busy||navigator.onLine===false} onClick={read}>Сверить характеристики</button>
  {message&&<small role="status">{message}</small>}
  {view?.item&&<><SurveyFacts item={view.item}/><CheckStoppedService view={view} rowId={rowId} roster={roster} disabled={disabled}/></>}
 </div>
}

function Passport({row,control,country=null,admission='',available=false,eligible=false,central=false}){
 const [expanded,expand]=useState(false)
 const roster=control.raw
 const {view:check,active,begin,current,finish,reset}=usePassportEvidence({text:'Срок сверки регистрации истёк. Повторите сверку.'})
 const obstacle=row.routeKind!=='direct'?'Прокси-маршрут. Нужна прямая регистрация.':
   row.managementAdmission==='allowed'?'Есть допуск к управлению. Сначала требуется отдельный отзыв и сверка зависимостей.':
   row.managementAdmission!=='not_admitted'?'Допуск не подтверждён.':
   !eligible?'Нет проверенного разрешения на отвязку этой записи.':
   !available?'Дождитесь завершения текущего действия.':'Доступна проверка условий отвязки. Для записи требуется свежий план.'
 async function verify(){
  if(!roster||active.current||control.loading||document.hidden||navigator.onLine===false)return
  const ticket=begin({text:'Проверяем запись…'})
  try{
   const value=await readFresh('controlServerRoster',null,35000,()=>current(ticket))
   if(!current(ticket)||passportElapsed(ticket,Date.now(),performance.now())>=35000){
    finish(ticket,{text:'Свежий реестр не подтверждён.'});return
   }
   const result=inspectRegistration(row,roster,value,Math.floor(Date.now()/1000))
   finish(ticket,result)
   if(result.mismatch)control.refresh()
  }catch{finish(ticket,{text:'Связь с реестром не подтверждена.'})}
 }
 return <details className="serverPassport" onToggle={e=>{
  expand(e.currentTarget.open)
  if(!e.currentTarget.open)reset()
 }}>
  <summary>{central?'Паспорт CONTROL':'Паспорт сервера'}</summary>
  <div className="stack">
   {!central&&<>
   <div className="row"><small>Запись CONTROL</small><b>{row.alias}</b></div>
   <div className="row"><small>Идентификатор записи</small><b>{row.id.slice(0,12)}</b></div>
   <div className="row"><small>Подключение</small><b>{row.routeKind==='direct'?'Напрямую':'Через прокси'} · {row.port}</b></div>
   <div className="row"><small>Управление</small><b>{admission}</b></div>
   <div className="row"><small>Страна</small><b>{country.code?controlCountryName(country.code)+' · '+countrySourceLabel(country):'Не подтверждена'}</b></div>
   <small>Реестр от {timestamp(roster.generatedAt)} · {observationText(row)}</small>
   <small>Сверяется регистрация. Состояние службы и срок аренды требуют собственных источников.</small>
   <small>{obstacle}</small>
   <button type="button" className="small" disabled={control.loading||!!active.current||navigator.onLine===false} onClick={verify}>Сверить с CONTROL</button>
   {check&&<small role="status">{check.revision&&roster.sourceRevision!==check.revision?'Реестр изменился. Повторите сверку.':check.text}{check.at?' · '+timestamp(check.at):''}</small>}
   </>}
   {expanded&&!check?.mismatch&&<ServerSurvey key={roster.items.map(x=>x.id).join('')} rowId={row.id}
    roster={roster} disabled={control.loading||!!active.current}/>}
  </div>
 </details>
}
function ControlInventory({needle,control,detachEnabled,onDetach}: {needle:string,control:ControlRead,detachEnabled:boolean,onDetach:(id:string)=>void}){
 const roster=control.raw
 const [countryPrefs,setCountryPrefs]=useState<ControlCountryPrefs|null>(readControlCountryPrefs)
 const [countryTarget,setCountryTarget]=useState<string|null>(null)
 const [copied,setCopied]=useState<string|null>(null)
 const [localError,setLocalError]=useState('')
 useEffect(()=>{if(!copied)return;const t=setTimeout(()=>setCopied(null),1500);return ()=>clearTimeout(t)},[copied])
 useEffect(()=>{if(countryTarget&&!roster?.items.some(row=>row.id===countryTarget))setCountryTarget(null)},[roster,countryTarget])
 const countryFor=(row)=>controlCountryPresentation(row,countryPrefs?.tags[row.id])
 const shown=roster?.items.filter(row=>{const country=countryFor(row);return matchesSearch([row.alias,row.address,String(row.port),controlServerPresentation(row).admission,country.code,controlCountryName(country.code)],needle)})
 const countries=countryPrefs?.countries||[]
 const common=commonControlCountries.filter(code=>countries.includes(code))
 const others=countries.filter(code=>!common.includes(code)).sort((a,b)=>controlCountryName(a).localeCompare(controlCountryName(b),'ru'))
 function saveCountry(id:string,code:string){
  const next=controlCountryTagChange(readControlCountryPrefs(),id,code)
  if(!next){setLocalError('Не удалось изменить локальную отметку страны.');return}
  try{
   if(window.Device.saveControlCountryTag(id,code)!==true)throw new Error('country_save')
   setCountryPrefs(next);setCountryTarget(null);setLocalError('')
  }catch{setLocalError('Не удалось сохранить отметку страны на устройстве.')}
 }
 function copyIp(id:string,ip:string){
  try{window.Device.copy(ip);setCopied(id);setLocalError('')}
  catch{setLocalError('Не удалось скопировать IP.')}
 }
 return <section className="serverGroup stack" aria-label="Серверы CONTROL">
  <div className="serverGroupTitle"><h2>Серверы CONTROL</h2>{roster&&<small>{needle?shown.length+' из '+roster.items.length:roster.items.length+' зарегистрировано'}</small>}</div>
  {roster&&<small className="controlRosterNote">Последние наблюдения, не текущая доступность.</small>}
  {localError&&<small role="alert" className="error">{localError}</small>}
  <span className="controlSrOnly" role="status" aria-live="polite">{copied?'IP скопирован':''}</span>
  {!roster?<small role="status">{control.loading?'Загружаем реестр CONTROL…':controlProblems[control.phase]||controlProblems.unavailable}</small>:shown?.length?
   <div className="controlRosterCards" role="list">{shown.map(row=>{
    const presentation=controlServerPresentation(row)
    const target:ControlTarget|null=controlDetachTarget(roster,row.id,Math.floor(Date.now()/1000))||controlPreflightDetachTarget(roster,row.id,Math.floor(Date.now()/1000))
    const allowed=detachEnabled&&!!target
    const country=countryFor(row),code=country.code,flag=controlCountryFlag(code)
    const admission=row.managementAdmission==='allowed'?'Допущен':row.managementAdmission==='not_admitted'?'Без допуска':'Допуск неизвестен'
    const obs=controlObservation(row)
    const observed=obs.at?(row.observedStatus==='ok'?'Проверка OK':row.observedStatus==='failed'?'Проверка: ошибка':'Проверка: нет результата')+' · '+timestamp(obs.at):'Нет наблюдений'
    const countryTitle=code?'Страна для '+row.alias+': '+controlCountryName(code)+' · '+countrySourceLabel(country):'Страна для '+row.alias+': автоматически не определена; можно исправить'
    return <div key={row.id} className="card controlRosterRow" role="listitem">
     <button type="button" className="controlCountryButton" aria-label={countryTitle} title={countryTitle} aria-expanded={countryTarget===row.id}
       onClick={()=>{if(!countryPrefs){setLocalError('Локальные отметки страны недоступны.');return}setLocalError('');setCountryTarget(countryTarget===row.id?null:row.id)}}>
      {flag?<span className="controlCountryFlag" aria-hidden="true">{flag}</span>:<Globe size={21} aria-hidden="true"/>}
     </button>
     <div className="controlServerIdentity"><b>{row.alias}</b><div className="controlEndpointLine"><span>{row.address}</span><small>порт {row.port}</small></div></div>
     <button type="button" className="controlCopy" aria-label={'Копировать IP '+row.alias} title={'Копировать IP '+row.alias}
       onClick={()=>copyIp(row.id,row.address)}>{copied===row.id?<Check size={18} aria-hidden="true"/>:<Copy size={18} aria-hidden="true"/>}</button>
     <div className="controlServerMeta"><span className={'controlAdmission '+row.managementAdmission} aria-label={presentation.admission}>{admission}</span>
      <small className="controlLastObservation" aria-label={observationText(row)}>{observed}</small>
      {presentation.route&&<small className="controlRoute">{presentation.route}</small>}
      {code&&<small className="controlCountrySource">{controlCountryName(code)} · {countrySourceLabel(country)}</small>}
     </div>
     {countryTarget===row.id&&countryPrefs&&<div className="controlCountryPicker">
      <label className="field">Страна · исправление при необходимости<select aria-label={'Страна '+row.alias} value={countryPrefs.tags[row.id]||''} onChange={e=>saveCountry(row.id,e.currentTarget.value)}>
       <option value="">{automaticCountryLabel(row)}</option>
       {!!common.length&&<optgroup label="Часто используемые">{common.map(c=><option key={c} value={c}>{controlCountryFlag(c)} {controlCountryName(c)}</option>)}</optgroup>}
       {!!others.length&&<optgroup label="Другие страны">{others.map(c=><option key={c} value={c}>{controlCountryFlag(c)} {controlCountryName(c)}</option>)}</optgroup>}
      </select></label><button type="button" className="small" onClick={()=>setCountryTarget(null)}>Закрыть</button>
     </div>}
     <Passport key={row.id+roster.sourceRevision} row={row} control={control} country={country} admission={admission} available={allowed} eligible={!!target}/>
     {allowed&&<button type="button" className="small controlDetach" onClick={()=>onDetach(row.id)}>Отвязать от CONTROL</button>}
    </div>
   })}</div>:<small>{roster.items.length?'Серверы по этому запросу не найдены.':'В реестре CONTROL нет зарегистрированных VPS.'}</small>}
  {shown?.some(row=>row.managementAdmission==='allowed')&&<small className="controlRosterNote">Отвязка доступна только для разрешённых записей без допуска и активных зависимостей. Аренда VPS сохраняется.</small>}
 </section>
}

function ControlSummary({control,disabled,refresh,showPassport}: {control:ControlRead,disabled:boolean,refresh:()=>void,showPassport:boolean}){
 const roster=control.raw
 return <section className="card serverControl" aria-label="CONTROL, центральный сервер">
  <Server size={23} aria-hidden="true"/>
  <div className="serverControlText"><b>CONTROL</b><small>Центральный сервер</small>
   <small>{roster?'Реестр · '+timestamp(roster.generatedAt):control.loading?'Получение реестра…':'Реестр не подтверждён'}</small>
   {roster&&<small>Доступность не проверена · {observationText(roster.control)}</small>}
  </div>
  <button type="button" className="small serverRefresh" aria-label="Обновить реестр и подготовку VPS" disabled={disabled} onClick={refresh}><RefreshCw size={17} aria-hidden="true"/><span>{control.loading?'…':'Обновить'}</span></button>
  {showPassport&&roster&&<Passport key={roster.sourceRevision} central row={roster.control} control={control}/>}
 </section>
}


type ControlTarget=NonNullable<ReturnType<typeof controlRegisterTarget>> & {preflightOnly?:boolean}
type ControlPlan=NonNullable<ReturnType<typeof normalizeControlPlan>>
type ControlPending=NonNullable<ReturnType<typeof normalizeControlPending>>
function nativeControlPending(){
 try{
  const d=window.Device
  if(typeof d?.controlRegistryPending!=='function'||typeof d?.saveControlRegistryPending!=='function'||typeof d?.clearControlRegistryPending!=='function')
   return {value:null,available:false,invalid:false}
  const raw=d.controlRegistryPending()
  if(raw==='')return {value:null,available:true,invalid:false}
  const value=normalizeControlPending(raw)
  return {value,available:true,invalid:!value}
 }catch{return {value:null,available:false,invalid:true}}
}
const registryHash=(text:string)=>window.Device.registryHash(text)
function newControlNonce(){
 const bytes=new Uint8Array(16)
 crypto.getRandomValues(bytes)
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}
function endpointText(address:string,port:number){
 return (address.includes(':')?'['+address+']':address)+':'+port
}
function ControlRegistrationPanel({kind,target,suggestedAlias,control,busy,runPlan,commit,cancel}:{
 kind:'add'|'detach',target:ControlTarget|null,suggestedAlias:string,control:ControlRead,busy:boolean,
 runPlan:(op:string,body:object)=>Promise<unknown>,commit:(plan:ControlPlan,target:ControlTarget)=>Promise<void>,cancel:()=>void
}){
 const initial=controlOwnedAliasSuffix(suggestedAlias.trim().toLowerCase())??'vps-001'
 const [aliasSuffix,setAliasSuffix]=useState(initial)
 const [plan,setPlan]=useState<ControlPlan|null>(null),[error,setError]=useState('')
 const [clock,setClock]=useState(()=>Math.floor(Date.now()/1000))
 useEffect(()=>{setPlan(null);setError('')},[target?.rosterRevision,target?.serverId,target?.enrollmentId])
 useEffect(()=>{
  if(!plan)return
  const timer=setInterval(()=>setClock(Math.floor(Date.now()/1000)),1000)
  return ()=>clearInterval(timer)
 },[plan])
 const name=kind==='add'?(controlOwnedAlias(aliasSuffix)||''):target?.alias||''
 const checked=target&&!target.preflightOnly&&plan&&plan.planHash===control.raw?.capabilityProofRevision&&controlPlanRequest(target,name,control.raw,clock)?normalizeControlPlan({status:'PREPARED',plan},target,name,clock):null
 async function prepare(){
  if(!target||busy)return
  const request=controlPlanRequest(target,name,control.raw,Math.floor(Date.now()/1000))||controlOnDemandPlanRequest(target,name,control.raw,Math.floor(Date.now()/1000))
  if(!request){setError(kind==='add'?'Проверьте имя и актуальность разрешения CONTROL.':'CONTROL не подтвердил возможность удалить регистрацию.');return}
  setError('');setPlan(null)
  try{
   const result=await runPlan(request.op,request.body)
   const next=normalizeControlPlan(result,target,name,Math.floor(Date.now()/1000))
   if(!next){setError(registrationHoldText((result as {reason?:unknown})?.reason)||'CONTROL не подтвердил точный план. Обновите реестр.');return}
   setClock(Math.floor(Date.now()/1000));setPlan(next)
  }catch{setError('Не удалось получить подтверждённый план. Автоматический повтор не выполнялся.')}
 }
 return <section className="card stack serverForm controlRegistrationPanel" aria-label={kind==='add'?'Регистрация в CONTROL':'Отвязка от CONTROL'}>
  <h2>{kind==='add'?'Регистрация в CONTROL':'Отвязка от CONTROL'}</h2>
  {!target?<small role="status">Разрешение CONTROL устарело или больше недоступно. Обновите реестр.</small>:<>
   <small>{endpointText(target.address,target.port)}</small>
   {kind==='add'&&!plan&&<label className="field">Имя SSH-регистрации<input autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={31} placeholder="vps-001" value={aliasSuffix} disabled={busy} onChange={e=>{setAliasSuffix(e.target.value);setError('')}} onPaste={e=>{
     e.preventDefault();const suffix=controlOwnedAliasSuffix(e.clipboardData.getData('text'));if(suffix===null){setError('Имя: 1–31 латинская буква в нижнем регистре, цифра или дефис между ними.');return}
     setAliasSuffix(suffix);setError('')
    }}/><small>{name?'SSH: '+name:'1–31 символ: a–z, 0–9, дефис между ними'}</small></label>}
   {kind==='detach'&&<b>{target.alias}</b>}
   {target.preflightOnly&&<small>Сначала проверка и точный план. Изменений без вашего подтверждения не будет.</small>}
   <small>{kind==='add'?'Добавляется только запись CONTROL. Новые права управления не выдаются.':'Удаляется только регистрация в CONTROL. VPS у хостинга, нода в панели и DNS не изменяются.'} Изменений у провайдера и на удалённом сервере не будет.</small>
   {plan&&<div className="controlPlanExact"><b>{plan.alias} · {endpointText(plan.address,plan.port)}</b><small>Точный план CONTROL · действует до {timestamp(plan.expiresAt)}</small></div>}
   {plan&&!checked&&<small role="status">План устарел. Получите свежий план.</small>}
  </>}
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="row">
   {checked?<button type="button" className="action main" disabled={busy||!target} onClick={()=>{if(target)void commit(checked,target)}}>{kind==='add'?'Подтвердить регистрацию':'Подтвердить отвязку'}</button>:
    target&&<button type="button" className="small" disabled={busy||(kind==='add'&&!name)} onClick={()=>void prepare()}>{busy?'Проверка…':target.preflightOnly?'Проверить и получить план':'Получить план'}</button>}
   <button type="button" className="small" disabled={busy} onClick={cancel}>Отмена</button>
  </div>
 </section>
}
function PendingControlPanel({pending,invalid,busy,check}: {pending:ControlPending|null,invalid:boolean,busy:boolean,check:()=>void}){
 if(invalid)return <section className="card stack"><small role="alert">Сохранённая локальная запись операции не подтверждена. Новая регистрация или удаление регистрации заблокированы.</small></section>
 if(!pending)return null
 const state=pending.outcome==='COMMITTED'?'CONTROL подтвердил операцию. Ожидается новый реестр.':
  pending.outcome==='ROLLED_BACK'?'CONTROL сообщил об откате. Ждём сверки исходного реестра.':
  pending.outcome==='HOLD'?'CONTROL остановил операцию: требуется подтверждение состояния.':'Результат операции пока неизвестен.'
 return <section className="card stack controlRegistrationPanel" aria-label="Незавершённая проверка операции CONTROL">
  <h2>{pending.operation==='add'?'Регистрация CONTROL':'Отвязка от CONTROL'}</h2>
  <b>{pending.alias} · {endpointText(pending.address,pending.port)}</b>
  <small role="status">{state} Запись операции сохранена. Повтор записи не выполняется.</small>
  <button type="button" className="small" disabled={busy} onClick={check}>{['COMMITTED','ROLLED_BACK'].includes(pending.outcome)?'Проверить реестр':'Проверить состояние'}</button>
 </section>
}

// Prepared rows are distinct retained workflow records, not CONTROL registrations.
function PreparedInventory({rows,enabled,canEnroll,needle,nowSec,busy,archiveRequest,archiveReason,archive}:{
 rows:Vps[],enabled:boolean,canEnroll:boolean,needle:string,nowSec:number,busy:boolean,
 archiveRequest:(row:Vps)=>ReturnType<typeof controlArchiveRequest>,archiveReason:(row:Vps)=>string,archive:(row:Vps)=>Promise<void>
}){
 const [prefs,setPrefs]=useState<ControlCountryPrefs|null>(readControlCountryPrefs)
 const [countryTarget,setCountryTarget]=useState<string|null>(null)
 const [copied,setCopied]=useState<string|null>(null)
 const [error,setError]=useState('')
 const [confirm,setConfirm]=useState<{id:string,key:string}|null>(null)
 useEffect(()=>{if(!copied)return;const t=setTimeout(()=>setCopied(null),1500);return ()=>clearTimeout(t)},[copied])
 useEffect(()=>{if(busy)setConfirm(null)},[busy])
 useEffect(()=>{setConfirm(null)},[needle])
 const countries=prefs?.countries||[]
 const common=commonControlCountries.filter(c=>countries.includes(c))
 const others=countries.filter(c=>!common.includes(c)).sort((a,b)=>controlCountryName(a).localeCompare(controlCountryName(b),'ru'))
 const info=(row:Vps)=>{const id=preparedCountryTagId(row);return controlCountryPresentation(row,id?prefs?.tags[id]:undefined)}
 const shown=rows.filter(row=>{const c=info(row);return matchesSearch([row.name,row.ip,address(row),c.code,controlCountryName(c.code)],needle)})
 function save(id:string,code:string){
  const next=controlCountryTagChange(readControlCountryPrefs(),id,code)
  if(!next){setError('Не удалось изменить локальную отметку страны.');return}
  try{
   if(window.Device.saveControlCountryTag(id,code)!==true)throw new Error('country_save')
   setPrefs(next);setCountryTarget(null);setError('')
  }catch{setError('Не удалось сохранить отметку страны на устройстве.')}
 }
 function copy(row:Vps){
  try{window.Device.copy(row.ip);setCopied(row.id);setError('')}
  catch{setError('Не удалось скопировать IP.')}
 }
 return <section className="serverGroup stack" aria-label="Подготовленные VPS">
  <div className="serverGroupTitle"><h2>Подготовленные VPS</h2><small>Записи · не проверка доступности</small></div>
  {enabled&&!canEnroll&&<small>Подготовка новых VPS пока недоступна.</small>}
  {error&&<small role="alert" className="error">{error}</small>}
  <span className="controlSrOnly" role="status" aria-live="polite">{copied?'IP скопирован':''}</span>
  {!enabled?<small>Список записей подготовки пока недоступен.</small>:shown.length?
   <div className="controlRosterCards" role="list">{shown.map(row=>{
    const record=recordPresentation(row,nowSec),country=info(row),flag=controlCountryFlag(country.code),tagId=preparedCountryTagId(row)
    const name=row.name||row.ip,request=busy?null:archiveRequest(row)
    const key=request?request.expectedRevision:''
    const confirming=!!request&&confirm?.id===row.id&&confirm.key===key
    const title=country.code?'Страна для '+name+': '+controlCountryName(country.code)+' · '+countrySourceLabel(country):'Страна для '+name+': автоматически не определена; можно исправить'
    return <article key={row.id} className="card controlRosterRow preparedRosterRow" role="listitem">
     {tagId&&prefs?<button type="button" className="controlCountryButton" aria-label={title} title={title}
       aria-expanded={countryTarget===row.id} onClick={()=>{setError('');setCountryTarget(countryTarget===row.id?null:row.id)}}>
       {flag?<span className="controlCountryFlag" aria-hidden="true">{flag}</span>:<Globe size={21} aria-hidden="true"/>}</button>:
       <span className="controlCountryButton" aria-label={title}>{flag?<span className="controlCountryFlag" aria-hidden="true">{flag}</span>:<Globe size={21} aria-hidden="true"/>}</span>}
     <a className="controlServerIdentity preparedIdentity" href={'#servers/'+row.id} aria-label={'Открыть '+name}>
      <b>{name}</b><div className="controlEndpointLine"><span>{address(row)}</span><ChevronRight size={14} aria-hidden="true"/></div>
     </a>
     <button type="button" className="controlCopy" aria-label={'Копировать IP '+name} title={'Копировать IP '+name} onClick={()=>copy(row)}>
      {copied===row.id?<Check size={18} aria-hidden="true"/>:<Copy size={18} aria-hidden="true"/>}</button>
     <div className="controlServerMeta preparedMeta">
      <small>{statusLabel(row)}</small><small>{record.record} · {record.at?timestamp(record.at):'дата неизвестна'}</small>
      {country.code&&<small className="controlCountrySource">{controlCountryName(country.code)} · {countrySourceLabel(country)}</small>}
      {!request&&!busy&&archiveReason(row)&&<small className="preparedArchiveReason">{archiveReason(row)}</small>}
     </div>
     {tagId&&prefs&&countryTarget===row.id&&<div className="controlCountryPicker">
      <label className="field">Страна · исправление при необходимости<select aria-label={'Страна '+name} value={prefs.tags[tagId]||''} onChange={e=>save(tagId,e.currentTarget.value)}>
       <option value="">{automaticCountryLabel(row)}</option>
       {!!common.length&&<optgroup label="Часто используемые">{common.map(c=><option key={c} value={c}>{controlCountryFlag(c)} {controlCountryName(c)}</option>)}</optgroup>}
       {!!others.length&&<optgroup label="Другие страны">{others.map(c=><option key={c} value={c}>{controlCountryFlag(c)} {controlCountryName(c)}</option>)}</optgroup>}
      </select></label><button type="button" className="small" onClick={()=>setCountryTarget(null)}>Закрыть</button>
     </div>}
     {request&&(confirming?<div className="preparedArchiveConfirm" role="group" aria-label={'Архивировать запись '+name}>
      <small>Архивировать «{name}» в списке подготовки? Сам VPS у хостинга, нода в панели и DNS не изменяются.</small>
      <div className="row"><button type="button" className="small" disabled={busy} onClick={()=>{setConfirm(null);void archive(row)}}>Подтвердить архивирование</button>
       <button type="button" className="small" disabled={busy} onClick={()=>setConfirm(null)}>Отмена</button></div>
     </div>:<button type="button" className="small controlDetach" onClick={()=>setConfirm({id:row.id,key})}>Архивировать подготовку</button>)}
    </article>
    })}</div>:<small>{rows.length?'Записи по этому запросу не найдены.':'Записей подготовки пока нет.'}</small>}
 </section>
}

type NativeRoleBridge = {
 roleApprovalView:()=>string
 inspectRole:(preparationId:string)=>void
 reconcileRole:()=>void
 closeVerifiedRole:()=>void
}
type NativeRoleState = {pending:boolean,busy:boolean,notice:string,invalid?:boolean,ref?:string,
 approvalStatus?:string,operationStatus?:string,verified?:boolean}
function nativeRoleBridge():NativeRoleBridge|null{
 const d=window.Device as unknown as Partial<NativeRoleBridge>|undefined
 return d&&typeof d.roleApprovalView==='function'&&typeof d.inspectRole==='function'&&
  typeof d.reconcileRole==='function'&&typeof d.closeVerifiedRole==='function'?d as NativeRoleBridge:null
}
function readNativeRole():NativeRoleState{
 const d=nativeRoleBridge()
 if(!d)return {pending:false,busy:false,notice:''}
 try{
  const v=JSON.parse(d.roleApprovalView())
  if(typeof v.pending!=='boolean'||typeof v.busy!=='boolean'||typeof v.notice!=='string')throw new Error()
  return v
 }catch{return {pending:true,busy:false,invalid:true,notice:'Сохранённое состояние роли не подтверждено.'}}
}
function RoleApprovalPanel({item,disabled,statusDisabled}:{item:Vps|null,disabled:boolean,statusDisabled:boolean}){
 const [state,setState]=useState<NativeRoleState>(readNativeRole)
 useEffect(()=>{
  const update=()=>setState(readNativeRole())
  const events=['roleApprovalChanged','entryLockChanged','hashchange']
  events.forEach(e=>window.addEventListener(e,update))
  update()
  return()=>events.forEach(e=>window.removeEventListener(e,update))
 },[])
 const d=nativeRoleBridge()
 const eligible=!!item&&item.mode==='safe'&&item.state==='ready'&&item.archived!==true&&idPattern.test(item.id)
 if(!d||(!eligible&&!state.pending))return null
 return <div className="card stack">
  <b>Допуск роли MONITOR</b>
  {state.notice&&<small role="status">{state.notice}</small>}
  {state.pending?<>
   <small>{state.invalid?'Новые действия заблокированы до проверки сохранённой ссылки.':
    state.verified?'Историческая квитанция подтверждена. Текущее здоровье роли проверяется отдельно.':
    state.approvalStatus==='APPROVED'?'Согласие принято, итог операции ещё не подтверждён.':
     'Сверяем прежний план без повторной отправки.'}</small>
   {!state.invalid&&<button type="button" className="small" disabled={state.busy||statusDisabled} onClick={()=>d.reconcileRole()}>Сверить состояние роли</button>}
   {state.verified&&<button type="button" className="small" disabled={state.busy} onClick={()=>d.closeVerifiedRole()}>Закрыть проверку</button>}
  </>:eligible&&<button type="button" className="small" disabled={disabled||state.busy} onClick={()=>d.inspectRole(item!.id)}>Проверить допуск роли</button>}
 </div>
}

export function Servers({route}: {route?: string}) {
 const [snapshot, setSnapshot] = useState<Status | null>(null)
 const [loadedScope, setLoadedScope] = useState<string | null>(null)
 const [stale, setStale] = useState(true)
 const [unavailable, setUnavailable] = useState('')
 const [loading, setLoading] = useState(false)
 const [busy, setBusy] = useState(false)
 const [error, setErrorText] = useState('')
 const pendingErrorScope=useRef<string|null>(null)
 function setError(text:string, ownPendingScope:string|null=null){
  pendingErrorScope.current=ownPendingScope
  setErrorText(text)
 }
 const [search, setSearch] = useState('')
 const [archiveNotice,setArchiveNotice]=useState('')
 const [initialArchive]=useState(()=>loadArchive(window.Device))
 const [archiveFault,setArchiveFault]=useState(initialArchive===null)
 const [archivePending,setArchivePending]=useState<Map<string,PendingArchive>>(()=>initialArchive??new Map())
 const archivePendingRef=useRef(archivePending)
 const control=useControlRoster()
 const [nativeChoice,setNativeChoice]=useState<{operation:'add'|'detach',id:string}|null>(null)
 const [pendingState,setPendingState]=useState(nativeControlPending)
 const pendingControl=useRef<ControlPending|null>(pendingState.value)
 const registryEpoch=useRef(0)
 const [registryNotice,setRegistryNotice]=useState('')
 const sequence = useRef(0)
 const polling = useRef(false)
 const inFlightScope = useRef<string | null>(null)
 const interruptedMutation = useRef(false)
 const mutation = useRef(false)
 const mounted = useRef(false)
 const latestRoute = useRef(route)
 latestRoute.current = route
 function rememberArchivePending(id:string,value:PendingArchive|null){
  const next=new Map(archivePendingRef.current)
  if(value)next.set(id,value);else next.delete(id)
  archivePendingRef.current=next
  if(mounted.current)setArchivePending(next)
 }
 const scope = route && route !== 'new' ? route : null
 const currentSnapshot = loadedScope === scope ? snapshot : null
 const offline = navigator.onLine === false
 const ready = !!currentSnapshot?.enabled && !stale && !offline && !archiveFault
 function invalidate() {
  ++sequence.current
  polling.current = false
  setLoading(false)
  setStale(true)
 }

 async function refresh(forceFresh=false) {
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
   const stored=loadArchive(window.Device)
   if(stored===null)setArchiveFault(true)
   else if(!mutation.current){
    const current=Array.from(archivePendingRef.current.values())[0]
    const saved=Array.from(stored.values())[0] as PendingArchive|undefined
    if(current?.tag!==saved?.tag||current?.receipt?.archiveRevision!==saved?.receipt?.archiveRevision){
     archivePendingRef.current=stored
     setArchivePending(stored)
    }
   }
   const pendingAtRead=archivePendingRef.current
   const observedAt=Date.now()
   const observedTick=performance.now()
   const hasPending=pendingAtRead.size>0
   // Only a new unscoped owner-authenticated status can reconcile deletion.
   const statusBody=hasPending?null:requestedScope ? {workflowId:requestedScope} : null
   const freshRead=hasPending||forceFresh===true||(requestedScope!==null&&pendingErrorScope.current===requestedScope)
   const next=freshRead?await readFresh('vpsWorkflowStatus',statusBody,35000):await api('vpsWorkflowStatus','GET',statusBody,35000)
   if (typeof next?.enabled !== 'boolean' || (next.enabled && !Array.isArray(next.items))) throw new Error('invalid_reply')
   if (request !== sequence.current) return
   if (next.enabled) for (const row of next.items) {
    // Count transport time against the ticket. Legacy access commands last only until the next poll.
    const ttl = row.bootstrapTtlSeconds
    const legacy = ttl === undefined && row.state === 'awaiting_access'
    row.commandDeadline = !row.bootstrapCommand ? 0 : legacy ? started + 10000
     : Number.isFinite(ttl) && ttl > 0 ? started + Math.min(ttl, 1800) * 1000 : 0
   }
   if(stored!==null&&hasPending&&archivePendingRef.current===pendingAtRead){
    for(const [id,value] of pendingAtRead){
     const received=Date.now()
     const coherent=Math.abs(received-observedAt-(performance.now()-observedTick))<1500
     const result=resolveArchive(window.Device,next,value,Math.floor(received/1000),coherent?Math.floor(observedAt/1000):null)
     if(!result)continue
     if(window.Device.finishArchive(value.tag,value.receipt?.archiveRevision||'')!==true){
       setArchiveFault(true)
       break
     }
     rememberArchivePending(id,null)
     setArchiveNotice(result==='archived'?'CONTROL подтвердил архивирование подготовки. VPS сохранён.':
       'Запись остаётся активной. Для архивирования потребуется новое подтверждение.')
    }
   }
   if((!hasPending||requestedScope===null)&&clearScopedSafePendingBanner(pendingErrorScope.current,requestedScope,latestRoute.current,next,freshRead))setError('')
   setSnapshot(next)
   setLoadedScope(requestedScope)
   setUnavailable('')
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

 const rows = archiveVisibleRows(currentSnapshot?.enabled ? currentSnapshot.items : [],archivePending)
 const item = route && route !== 'new' ? rows?.find(row => row.id === route) : null

 async function act(op: string, body: object) {
  if (mutation.current || !ready || navigator.onLine === false || (item&&archivePendingRef.current.has(item.id))) return false
  mutation.current = true
  interruptedMutation.current = false
  invalidate()
  setBusy(true)
  setStale(true)
  setError('')
  const initialRoute = latestRoute.current
  let freshAfterAction=false
  try {
   const result = await api(op, 'POST', body)
   const pending=initialRoute===latestRoute.current?safePreflightPendingDisposition(op,body,result,initialRoute,item):null
   freshAfterAction=!!pending
   // A registered ID is a receipt. The next status request supplies all displayed state.
   if (op === 'vpsStartWorkflow' && initialRoute === 'new' && location.hash === '#servers/new' && idPattern.test(result?.id || '')) {
    location.hash = '#servers/' + result.id
   } else if (result?.reason && initialRoute === latestRoute.current &&
              !(op === 'vpsConfirmFingerprint' && result.canRepairApt && result.bootstrapCommand) &&
              !(op === 'vpsCheckAccess' && item?.canRepairApt && result.state === 'awaiting_access' && result.reason === item.reason) &&
              !pending?.accepted) {
    setError(reasons[result.reason] || 'CONTROL вернул код ' + result.reason + '.',pending?.scope||null)
    return false
   }
   return true
  } catch (failure) {
   if (initialRoute === latestRoute.current) setError(actionError(failure))
   return false
  } finally {
   mutation.current = false
   interruptedMutation.current = false
   if (mounted.current && !document.hidden) await refresh(freshAfterAction)
   if (mounted.current) setBusy(false)
  }
 }

 async function archiveEnrollment(row:Vps,fromList=false){
  if(mutation.current||archiveFault||archivePendingRef.current.size>0||(fromList?!!latestRoute.current:latestRoute.current!==row.id)||navigator.onLine===false||document.hidden||pendingControl.current?.enrollmentId===row.id||nativeChoice?.operation==='add'&&nativeChoice.id===row.id)return
  const intended=archiveConflictClear(row)?controlArchiveRequest(currentSnapshot,row,ready,Math.floor(Date.now()/1000),control.raw):null
  if(!intended){setError('CONTROL не подтвердил архивирование этой записи. Обновите состояние.');return}
  mutation.current=true
  interruptedMutation.current=false
  invalidate()
  setBusy(true);setError('');setArchiveNotice('')
  const initialRoute=latestRoute.current,initialHash=location.hash
  let confirmed=false,sent=false
  let operation:PendingArchive|null=null
  try{
   // Proof changes as the authoritative snapshot refreshes. Do not send the old token.
   const fresh=await readFresh('vpsWorkflowStatus',null,35000)
   if(!mounted.current||interruptedMutation.current||initialRoute!==latestRoute.current||location.hash!==initialHash||navigator.onLine===false||document.hidden||pendingControl.current?.enrollmentId===row.id)throw new Error('archive_preflight_changed')
   const matches=Array.isArray(fresh?.items)?fresh.items.filter((candidate:Vps)=>candidate?.id===row.id):[]
   const actual=matches.length===1?matches[0]:null
   const request=actual&&controlArchiveRequest(fresh,actual,true,Math.floor(Date.now()/1000),control.raw)
   if(!actual||!archiveConflictClear(actual)||!sameArchiveIdentity(row,actual)||!request||
      request.workflowId!==intended.workflowId||request.expectedRevision!==intended.expectedRevision||request.confirmAction!==intended.confirmAction)throw new Error('archive_preflight_changed')
   try{operation=armArchive(window.Device,actual,request)}
   catch{setArchiveFault(true);throw Error('archive_storage')}
   if(!operation)throw Error('archive_storage')
   rememberArchivePending(row.id,operation)
   sent=true
   const result=await api('vpsArchiveEnrollment','POST',request)
   const receipt=archiveReceipt(result,request)
   if(!receipt)throw new Error('archive_receipt_unconfirmed')
   if(window.Device.archiveAcknowledged(operation.tag,receipt.archiveRevision)!==true)throw Error('archive_storage')
   operation={...operation,receipt}
   rememberArchivePending(row.id,operation)
   // A write receipt alone never hides the item. Obtain a fresh, unscoped
   // owner list and exact retained archived marker, with no active item.
   const next=await readFresh('vpsWorkflowStatus',null,35000)
   if(resolveArchive(window.Device,next,{...operation,settled:true},Math.floor(Date.now()/1000))!=='archived')throw Error('archive_readback_unconfirmed')
   if(archivePendingRef.current.get(row.id)!==operation||window.Device.finishArchive(operation.tag,receipt.archiveRevision)!==true)throw Error('archive_storage')
   rememberArchivePending(row.id,null)
   if(mounted.current&&!interruptedMutation.current&&initialRoute===latestRoute.current&&location.hash===initialHash&&navigator.onLine!==false&&!document.hidden){
    confirmed=true
    setSnapshot(next);setLoadedScope(null);setStale(false);setUnavailable('')
    setArchiveNotice('Запись удалена из списка подготовки. VPS, нода и DNS не изменялись.')
    location.hash='#servers'
   }
  }catch{
   if(mounted.current&&initialRoute===latestRoute.current&&!sent)setError('Запись изменилась или CONTROL не подтвердил актуальность. Запрос удаления не отправлен. Обновите список.')
   // The retained row itself shows the unresolved POST; no success or replay.
  }finally{
   if(operation&&archivePendingRef.current.get(row.id)===operation)rememberArchivePending(row.id,{...operation,settled:true})
   mutation.current=false;interruptedMutation.current=false
   if(mounted.current&&!document.hidden&&!confirmed)await refresh(true)
   if(mounted.current)setBusy(false)
  }
 }

 const pendingValue=pendingState.value
 const nativeReady=!archiveFault&&pendingState.available&&!pendingState.invalid&&!pendingValue&&!busy&&!offline
 function selectedNativeTarget(){
  if(!nativeChoice)return null
  const now=Math.floor(Date.now()/1000)
  return nativeChoice.operation==='add'?
   (item&&item.id===nativeChoice.id?(controlRegisterTarget(currentSnapshot,item,ready,now,control.raw)||controlPreflightRegisterTarget(currentSnapshot,item,ready,now,control.raw)):null):
   controlDetachTarget(control.raw,nativeChoice.id,now)||controlPreflightDetachTarget(control.raw,nativeChoice.id,now)
 }
 function keepPending(value:ControlPending){
  const valid=normalizeControlPending(value)
  if(!valid)return false
  try{
   if(window.Device.saveControlRegistryPending(JSON.stringify(valid))!==true)return false
   pendingControl.current=valid;setPendingState({value:valid,available:true,invalid:false})
   return true
  }catch{return false}
 }
 function clearPending(value:ControlPending){
  try{
   if(window.Device.clearControlRegistryPending(value.planHash,value.nonce)!==true)return false
   pendingControl.current=null;setPendingState({value:null,available:true,invalid:false})
   return true
  }catch{return false}
 }
 function openRegister(row:Vps){
  if(archivePendingRef.current.has(row.id))return
  if(nativeReady&&(controlRegisterTarget(currentSnapshot,row,ready,Math.floor(Date.now()/1000),control.raw)||controlPreflightRegisterTarget(currentSnapshot,row,ready,Math.floor(Date.now()/1000),control.raw))){
   setRegistryNotice('');setNativeChoice({operation:'add',id:row.id})
  }
 }
 function openDetach(id:string){
  if(nativeReady&&(controlDetachTarget(control.raw,id,Math.floor(Date.now()/1000))||controlPreflightDetachTarget(control.raw,id,Math.floor(Date.now()/1000)))){
   setRegistryNotice('');setNativeChoice({operation:'detach',id})
  }
 }
 async function runNativePlan(op:string,body:object){
  if(mutation.current||pendingControl.current||pendingState.invalid||!pendingState.available||navigator.onLine===false||document.hidden)throw new Error('registration_unavailable')
  const target=selectedNativeTarget(),alias=target?.operation==='add'?(body as {alias?:string}).alias||'':target?.alias||''
  const exact=controlPlanRequest(target,alias,control.raw,Math.floor(Date.now()/1000))||controlOnDemandPlanRequest(target,alias,control.raw,Math.floor(Date.now()/1000))
  if(!exact||op!==exact.op||JSON.stringify(body)!==JSON.stringify(exact.body))throw new Error('registration_plan_changed')
  const initialRoute=latestRoute.current
  mutation.current=true;interruptedMutation.current=false;setBusy(true)
  try{
   const result=await api(exact.op,'POST',exact.body)
   const plan=target?normalizeControlPlan(result,target,alias,Math.floor(Date.now()/1000)):null
   if(!plan||!target)return result
   if(!mounted.current||initialRoute!==latestRoute.current||document.hidden||navigator.onLine===false)throw new Error('registration_plan_changed')
   // PREPARED is not a commit grant. Obtain actual fresh signed CAPABILITIES
   // for the exact target/profile before making explicit confirmation available.
   const latest=await readFresh('controlServerRoster',null,35000)
   if(!mounted.current||initialRoute!==latestRoute.current||document.hidden||navigator.onLine===false)throw new Error('registration_proof_refresh_unconfirmed')
   const root=control.accept(latest),now=Math.floor(Date.now()/1000)
   const actual=target.operation==='add'?(item&&controlRegisterTarget(currentSnapshot,item,ready,now,root)):controlDetachTarget(root,target.serverId,now)
   if(!actual||actual.rosterRevision!==target.rosterRevision||actual.address!==target.address||actual.port!==target.port||
      actual.enrollmentId!==target.enrollmentId||actual.serverId!==target.serverId||actual.alias!==target.alias||!controlPlanRequest(actual,alias,root,now)||
      !normalizeControlPlan(result,actual,alias,now)||result.plan.planHash!==root?.capabilityProofRevision)
    throw new Error('registration_proof_refresh_unconfirmed')
   return result
  }finally{mutation.current=false;interruptedMutation.current=false;if(mounted.current)setBusy(false)}
 }
 async function verifyNativeReadback(pending:ControlPending){
  // Never reuse a cached or pre-commit read, even if its revision matches a rollback.
  const epoch=registryEpoch.current
  const current=()=>mounted.current&&registryEpoch.current===epoch&&pendingControl.current===pending&&
   !document.hidden&&navigator.onLine!==false
  if(!current())return
  try{
   const next=await readFresh('controlServerRoster',null,35000,current)
   if(!current())return
   const checked=control.accept(next)
   if(!controlRosterReadback(pending,checked,Math.floor(Date.now()/1000),registryHash)){
    setRegistryNotice('Свежий реестр ещё не подтвердил результат. Запись операции сохранена. Проверьте реестр повторно.')
    return
   }
   if(!current()||!clearPending(pending)){
    setRegistryNotice('Реестр подтверждён, но локальная отметка ещё не очищена. Проверьте реестр повторно.')
    return
   }
   const endpoint=endpointText(pending.address,pending.port)
   setRegistryNotice(pending.outcome==='ROLLED_BACK'?'Откат подтверждён. Исходная регистрация сверена с CONTROL.':
    pending.operation==='add'?'Регистрация '+pending.alias+' ('+endpoint+') подтверждена актуальным реестром CONTROL.':
    'Регистрация '+pending.alias+' ('+endpoint+') удалена из CONTROL. VPS, панель, DNS и провайдер не изменены.')
  }catch{
   if(current())setRegistryNotice('Не удалось получить подтверждённый новый реестр CONTROL. Повтор записи не выполняется.')
  }
 }
 async function finishNativeOutcome(pending:ControlPending,outcome:'COMMITTED'|'ROLLED_BACK'|'HOLD'){
  const updated={...pending,outcome}
  if(!keepPending(updated)){
   if(mounted.current)setRegistryNotice('Не удалось сохранить результат локально. При следующем входе проверим состояние по прежнему идентификатору.')
   return
  }
  // keepPending normalizes and stores a new immutable object.
  if(outcome==='COMMITTED'||outcome==='ROLLED_BACK'){
   if(pendingControl.current)await verifyNativeReadback(pendingControl.current)
   return
  }
  if(mounted.current)setRegistryNotice('CONTROL остановил операцию. Требуется проверка состояния; повтор записи не выполняется.')
 }
 async function readNativeStatus(pending:ControlPending){
  const request=controlStatusRequest(pending)
  if(!request||navigator.onLine===false||document.hidden)return
  try{
   const result=await api('controlServerStatus','POST',request)
   const outcome=normalizeControlOutcome(result)
   if(!outcome){if(mounted.current)setRegistryNotice('CONTROL пока не подтвердил результат. Запись операции сохранена.');return}
   await finishNativeOutcome(pending,outcome)
  }catch{
   if(mounted.current)setRegistryNotice('Не удалось подтвердить состояние CONTROL. Повтор записи не выполняется.')
  }
 }
 async function commitNative(plan:ControlPlan,target:ControlTarget){
  if(mutation.current||pendingControl.current||!pendingState.available||pendingState.invalid||navigator.onLine===false||document.hidden)return
  const actual=selectedNativeTarget()
  if(!actual||actual.preflightOnly===true||target.preflightOnly===true||actual.operation!==target.operation||actual.enrollmentId!==target.enrollmentId||actual.serverId!==target.serverId||
     actual.rosterRevision!==target.rosterRevision||actual.address!==target.address||actual.port!==target.port||actual.alias!==target.alias){
   setRegistryNotice('Точный объект или разрешение изменились. Получите свежий план.');return
  }
  let nonce=''
  try{nonce=newControlNonce()}catch{setRegistryNotice('Не удалось создать безопасный идентификатор операции. Запись не отправлена.');return}
  const request=controlCommitRequest(plan,actual,control.raw,Math.floor(Date.now()/1000),nonce,registryHash)
  if(!request){setRegistryNotice('План или разрешение CONTROL устарели. Запись не отправлена.');return}
  mutation.current=true;interruptedMutation.current=false;setBusy(true);setRegistryNotice('')
  if(!keepPending(request.pending)){
   mutation.current=false;setBusy(false);const current=nativeControlPending();pendingControl.current=current.value;setPendingState(current);setRegistryNotice('Не удалось надёжно сохранить идентификатор операции. Запись не отправлена.');return
  }
  setNativeChoice(null)
  try{
   let result:unknown
   try{result=await api('controlServerCommit','POST',request.body)}
   catch{await readNativeStatus(request.pending);return}
   const outcome=normalizeControlOutcome(result)
   if(outcome){await finishNativeOutcome(request.pending,outcome);return}
   // Unknown result: exact status only. Never invoke Commit again.
   await readNativeStatus(request.pending)
  }finally{
   mutation.current=false;interruptedMutation.current=false
   if(mounted.current&&!document.hidden)void refresh(true)
   if(mounted.current)setBusy(false)
  }
 }
 async function checkNativePending(expected?:ControlPending){
  const pending=pendingControl.current
  // The dialog delegates only the exact receipt selected in this render,
  // never whichever operation happens to be present when an old handler runs.
  if(!mounted.current||!pending||(expected!==undefined&&pending!==expected)||
     mutation.current||navigator.onLine===false||document.hidden)return
  mutation.current=true;interruptedMutation.current=false;setBusy(true);setRegistryNotice('')
  try{
   if(pending.outcome==='COMMITTED'||pending.outcome==='ROLLED_BACK')await verifyNativeReadback(pending)
   else await readNativeStatus(pending)
  }finally{
   mutation.current=false;interruptedMutation.current=false
   if(mounted.current)setBusy(false)
  }
 }
 useEffect(()=>{
  const reconcile=()=>{
   ++registryEpoch.current
   if(pendingControl.current&&!document.hidden&&navigator.onLine!==false)void checkNativePending()
  }
  reconcile()
  const events=['offline','online','entryLockChanged','pagehide']
  document.addEventListener('visibilitychange',reconcile)
  for(const name of events)window.addEventListener(name,reconcile)
  return ()=>{
   ++registryEpoch.current
   document.removeEventListener('visibilitychange',reconcile)
   for(const name of events)window.removeEventListener(name,reconcile)
  }
 },[])
 useEffect(()=>{
  if(!nativeChoice)return
  if(nativeChoice.operation==='add'&&route!==nativeChoice.id)setNativeChoice(null)
  else if(nativeChoice.operation==='detach'&&route)setNativeChoice(null)
 },[route])

 const needle=search.trim()
 const nowSec=Math.floor(Date.now()/1000)
 const heading=route==='new'?'Подготовка VPS':'Серверы'
 const canAdd=ready&&currentSnapshot.canEnroll===true
 const archiveRequestFor=(row:Vps)=>!archiveFault&&!!window.Device.armArchive&&archivePending.size===0&&archiveConflictClear(row)&&pendingValue?.enrollmentId!==row.id&&
   !(nativeChoice?.operation==='add'&&nativeChoice.id===row.id)?
   controlArchiveRequest(currentSnapshot,row,ready&&!busy,nowSec,control.raw):null
 const archiveAllowed=!!item&&!!archiveRequestFor(item)
 const registerAllowed=!!item&&!archivePending.has(item.id)&&nativeReady&&!nativeChoice&&!!(controlRegisterTarget(currentSnapshot,item,ready,nowSec,control.raw)||controlPreflightRegisterTarget(currentSnapshot,item,ready,nowSec,control.raw))
 const registerState=controlRegisterAvailability(currentSnapshot,item,ready,nowSec,control.raw)
 const registerReason=registerAllowed?'':item&&archivePending.has(item.id)?'Сначала дождитесь подтверждения архивирования.':offline?'Нет связи с CONTROL.':
   pendingState.invalid?'Не подтверждён статус предыдущей операции. Проверьте незавершённое действие.':
   !pendingState.available?'Проверка сохранённой операции недоступна на устройстве.':
   pendingValue||nativeChoice?'Сначала завершите текущее действие с регистрацией.':
   busy?'Выполняется другое действие.':
   registerState==='stale'||registerState==='roster_unavailable'?'Нет свежего подтверждения. Нажмите «Обновить» сверху.':
   registerState==='mismatch'?'CONTROL не подтвердил точное соответствие записи и сервера.':
   registrationHoldText(control.raw?.registrationAvailability?.reason)||'CONTROL не выдал разрешение на регистрацию этой записи. Нажмите «Обновить» сверху.'
 const archiveReasonFor=(row:Vps)=>{
  if(archivePending.has(row.id))return 'Архивирование не подтверждено. Обновите список.'
   if(archivePending.size)return 'Сначала сверьте предыдущее архивирование.'
   if(!window.Device.armArchive||archiveFault)return 'Журнал архивирования недоступен.'
  if(row.mode!=='safe'||row.state!=='ready'||row.archived===true)return ''
  if(controlRegisterAvailability(currentSnapshot,row,ready,nowSec,control.raw)==='registered')return 'IP уже используется в реестре CONTROL. Требуется проверка соответствия записи.'
  if(!ready||!control.raw)return 'Обновите данные для архивирования.'
  if(pendingValue?.enrollmentId===row.id||nativeChoice?.operation==='add'&&nativeChoice.id===row.id)return 'Завершите действие с этой записью.'
  return 'CONTROL пока не подтвердил архивирование этой записи.'
 }
 const refreshAll=()=>{control.refresh();void refresh(true);if(!route&&!document.hidden)(window.Device as unknown as {refreshCollectorOffer?:()=>void}).refreshCollectorOffer?.()}
 const helperPending=pendingValue&&(!route||
   (pendingValue.operation==='add'&&pendingValue.enrollmentId===route))?pendingValue:null
 return <section className="stack serverScreen" aria-label={heading}>
  <header className={'serverHeader'+(!route&&canAdd?' hasAdd':'')}>
   <a className="small serverBack" href={route?'#servers':'#home'} aria-label="Назад"><ChevronLeft size={22}/></a>
   <h1 className="page-title">{heading}</h1>
   {!route&&canAdd&&<a className="small serverEntry" href="#servers/new" aria-label="Подготовить VPS"><Plus size={16} aria-hidden="true"/><span className="serverAddLong">Подготовить</span><span className="serverAddShort">VPS</span></a>}
  </header>
  <SectionHelp key={JSON.stringify([route,nativeChoice?.id,helperPending?.planHash,helperPending?.nonce,helperPending?.outcome])}
    section={route==='new'?'newServer':'servers'}
    facts={item ? ((stale||offline?'Сохранённая запись. ':'Запись подготовки. ')+
      (Object.prototype.hasOwnProperty.call(labels,item.state)||blocked(item)?statusLabel(item):'Состояние неизвестно')+
      (recordPresentation(item,nowSec).at?' · '+age(item.updatedAt):' · время неизвестно')) :
      route==='new'?'Форма подготовки сервера.':route?'Выбранная запись недоступна.':'Реестр и история подготовки проверяются отдельно.'}
    operation={pendingState.invalid?'Нет подтверждения предыдущего действия.':helperPending?'Сверьте незавершённое действие с регистрацией.':
      pendingValue?'Другая запись имеет незавершённую операцию. Откройте список серверов для её сверки.':
      busy?'Выполняется действие.':item&&archivePending.has(item.id)?'Архивирование пока не подтверждено.':
      nativeChoice?'Открыта проверка регистрации.':stale||offline?'Свежий статус не получен.':loading?'Обновление статуса.':'Последний ответ получен.'}
    read={helperPending?()=>void checkNativePending(helperPending):refreshAll}
    label={helperPending?'Сверить сохранённую операцию':'Обновить статус'} disabled={busy||loading||control.loading||offline}/>
  {!route&&<><RepairSummary/><CollectorPilotPanel/></>}
  <ControlSummary control={control} disabled={busy||loading||control.loading||offline} refresh={refreshAll} showPassport={!route}/>
  {unavailable&&<p className="error" role="alert">Подготовка VPS: {unavailable} {currentSnapshot&&'Показаны сохранённые записи подготовки.'}</p>}
  {currentSnapshot?.enabled===false&&!stale&&<p>Подготовка VPS пока недоступна на CONTROL.</p>}
  {error&&<p className="error" role="alert">{error}</p>}
  {archiveFault&&<p role="alert">Не удалось проверить сохранённое действие. Изменения заблокированы. Откройте раздел заново, сохранив данные приложения.</p>}
  {archivePending.size>0&&<div className="card stack" role="status">
    <b>Проверяем архивирование подготовки</b>
    <small>Запрос не повторится. Сверяем запись с CONTROL. Сервер у хостинга остаётся на месте.</small>
    <button className="small" type="button" disabled={busy||loading||offline} onClick={()=>void refresh(true)}>Сверить архив</button>
  </div>}
  {!route&&archiveNotice&&<small className="mint" role="status">{archiveNotice}</small>}
  {registryNotice&&<small role="status">{registryNotice}</small>}
  <PendingControlPanel pending={pendingValue} invalid={pendingState.invalid} busy={busy} check={()=>void checkNativePending()}/>
  {nativeChoice&&!pendingValue&&<ControlRegistrationPanel kind={nativeChoice.operation} target={selectedNativeTarget()} suggestedAlias={item?.name||''} control={control} busy={busy} runPlan={runNativePlan} commit={commitNative} cancel={()=>setNativeChoice(null)}/>}
  {route==='new'&&currentSnapshot?.enabled&&currentSnapshot.canEnroll===true&&
   <VpsEditor enabled={canAdd} busy={busy} save={form=>act('vpsStartWorkflow',{...form,mode:'safe'})}/>}
  {route==='new'&&ready&&currentSnapshot.canEnroll!==true&&<p>Подготовка VPS пока недоступна на CONTROL.</p>}
  {item&&archivePending.has(item.id)&&<p role="status">Архивирование не подтверждено. Действия с записью заблокированы до проверки CONTROL.</p>}
  {item&&<ServerDetail key={item.id} item={item} disabled={!ready||busy||archivePending.has(item.id)} busy={busy} act={act} reload={refresh}
   archiveAllowed={archiveAllowed} archive={()=>archiveEnrollment(item)} registerAllowed={registerAllowed} register={()=>openRegister(item)} registerState={registerState} registerReason={registerReason}/>}
  {(!route||item)&&<RoleApprovalPanel item={item||null} disabled={!ready||busy||archivePending.size>0||!!pendingValue||!!nativeChoice||offline}
      statusDisabled={busy||offline}/>}
  {route&&route!=='new'&&!item&&ready&&!archivePending.has(route)&&<p>Запись подготовки отсутствует в текущем списке CONTROL.</p>}
  {!route&&<>
   <label className="field serverSearch"><Search size={17} aria-hidden="true"/><input type="search" aria-label="Поиск серверов" placeholder="Поиск по названию или IP" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   <ControlInventory needle={needle} control={control} detachEnabled={nativeReady&&!nativeChoice} onDetach={openDetach}/>
   <PreparedInventory rows={rows||[]} enabled={currentSnapshot?.enabled===true||archivePending.size>0} canEnroll={currentSnapshot?.canEnroll===true}
    needle={needle} nowSec={nowSec} busy={busy} archiveRequest={archiveRequestFor} archiveReason={archiveReasonFor} archive={row=>archiveEnrollment(row,true)}/>
   {((control.raw?.items.some(row=>row.countrySource==='dbip_lite'))||rows?.some(row=>row.countrySource==='dbip_lite'))&&
    <small className="controlRosterNote">{'Страны «по IP»: DB-IP Country Lite · '}<a href="https://db-ip.com/" target="_blank" rel="noreferrer">DB-IP</a></small>}
  </>}
 </section>
}
