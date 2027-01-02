from pathlib import Path
for asset in ('Health.tsx', 'health.css', 'healthLabels.mjs', 'catalog.mjs', 'healthSummary.mjs', 'helpGuide.mjs', 'rentForecast.mjs', 'NetworkTopology.tsx', 'network-topology.css', 'networkTopology.mjs'):
    Path('out/ui', asset).write_bytes(Path(__file__).with_name(asset).read_bytes())
Path("out/ui/requestSafety.mjs").write_bytes(Path(__file__).with_name("requestSafety.mjs").read_bytes())
Path("out/ui/financeProjection.mjs").write_bytes(Path(__file__).with_name("financeProjection.mjs").read_bytes())
Path("out/ui/rentalDateInput.mjs").write_bytes(Path(__file__).with_name("rentalDateInput.mjs").read_bytes())
Path("out/ui/shopFreshness.mjs").write_bytes(Path(__file__).with_name("shopFreshness.mjs").read_bytes())
Path("out/ui/shopPeriods.mjs").write_bytes(Path(__file__).with_name("shopPeriods.mjs").read_bytes())
Path("out/ui/subscriptionCopy.mjs").write_bytes(Path(__file__).with_name("subscriptionCopy.mjs").read_bytes())
p=Path('out/ui/mobile.tsx')
s=p.read_text()
# Adapt the shared mobile screen to native expenses and local reminders.
if '<aside className="card info">' in s:
    start=s.index('<aside className="card info">')
    s=s[:start]+s[s.index('</aside>',start)+len('</aside>'):]
if 'node?.alias || node?.name' not in s:
    s=s.replace('node?.name || "Нода"', 'node?.alias || node?.name || "Нода"')
if 'upravlenie:nodes-changed' not in s:
    for op in ('addEventListener','removeEventListener'):
        line=f'document.{op}("visibilitychange", tick);'
        s=s.replace(line,line+f'\nwindow.{op}("upravlenie:nodes-changed", tick);')
s=s[:s.index('function Search(')]+s[s.index('function Detail('):]
s=s.replace('import { Subscription }','import {Chrome,Banner,People,Journal,Shop,Expenses,Settings} from "./features";\nimport {Servers} from "./Servers";\nimport { Subscription }')
s=s.replace('Дата из названия в панели','Из названия в панели')
s=s.replace('export default function Mobile() {',"""export default function Mobile({theme,choose}) {
 const [filter,select]=useState('all')
 const [from,back]=useState('search')""")
s=s.replace('const hash = location.hash.slice(1);',"""const hash = location.hash.slice(1);
 if(hash.startsWith('edit/'))back(window.originTab||'search')
 if(['diagnostics/history','history','shop','search'].includes(hash))window.originTab=hash""").replace('create|search|edit',r'create|diagnostics(?:\/(?:events|history))?|history|settings|expenses(?:\/[a-f0-9-]+)?|servers(?:\/[A-Za-z0-9._:-]{1,100})?|shop|search|edit')
s=s.replace('if (screen === "home")','''const chrome=<Chrome screen={screen} theme={theme}/>
 if(screen==='diagnostics')return <main className="screen diagnostics">{chrome}<Diagnostics page={key} history={<Journal/>}/></main>
 if(screen==='servers')return <main className="screen">{chrome}<Servers route={key}/></main>
 const extra={settings:['Настройки',<Settings theme={theme} choose={choose}/>],history:['История действий',<Journal/>],shop:['Магазин',<Shop/>],expenses:['Расходы',<Expenses/>]}[screen]
 if(extra)return <main className="screen">{chrome}<div className="row heading"><h1 className="page-title">{extra[0]}</h1><a className="small" href={screen==='settings'?'#home':screen==='history'?'#search':'#settings'}>{screen==='settings'||screen==='history'?'Назад':'Настройки'}</a></div>{extra[1]}</main>
 if (screen === "home")''')
s=s.replace('<Hero demo={data?.demo ?? null} />','{chrome}<Banner theme={theme}><HealthSummary/></Banner>').replace('<div className="topbar">','{chrome}<div className="topbar">').replace('screen === "edit" ? "#search"','screen === "edit" ? "#"+from').replace(': "Изменить или продлить"',': screen==="search"?"Подписки":"Изменить или продлить"').replace('<Search q={q} change={change} />','<People q={q} change={change} filter={filter} select={select}/>')
s='import {Panel} from "./Panel";\n'+s[:s.index('function Card(')]+'function Card({node,detail=false}){return <Panel n={node} detail={detail}/>}\n'+s[s.index('function Detail('):]
start = s.index('<section className="records" aria-label="Ноды">')
end = s.index('</section>', start) + len('</section>')
assert s.count('<section className="records" aria-label="Ноды">') == 1
assert '<Card key={n.uuid} node={n} />' in s[start:end]
s = 'import {HomeNodes} from "./HomeNodes";\n' + s[:start] + '<HomeNodes nodes={data?.nodes} error={error} loaded={Boolean(data)} refresh={refresh}/>' + s[end:]
s=s.replace('className="topbar"','className="topbar brandbar"')
s='import {SectionHelp, HealthSummary, Diagnostics} from "./Health";\nimport {nodeFacts} from "./helpGuide.mjs";\n'+s
# Keep the detail readback consistent with the compact and full cards.
report_status = '''(current.state === "Онлайн" ? "Нода доступна" : current.state) +
            " · Xray — " +
            current.service'''
assert s.count(report_status) == 1
s = 'import {nodeCheckResult} from "./serverInventory.mjs";\n' + s.replace(report_status,'nodeCheckResult(current)')
assert s.count('<Card node={n} detail />') == 1
s=s.replace('function Detail({','function Detail({ outdated,').replace('<Detail key={key} n={node}', '<Detail key={key} outdated={!!error} n={node}')
s=s.replace('<Card node={n} detail />','''<SectionHelp section="node" facts={(outdated?"Сохранённые данные. ":"")+nodeFacts(n)}
        operation={busy?"Проверка или сохранение выполняется":"Штатная проверка ноды"}
        disabled={busy} read={()=>perform(false)} label="Проверить ноду"/>
      <Panel n={n} detail outdated={outdated}/>''')
s=s.replace('{node && data ? (','''{!node && <SectionHelp section="node" key={key} facts="Запись ноды пока недоступна."/>}
          {node && data ? (''')
p.write_text(s)
p=Path('out/ui/subscription.tsx')
s=p.read_text().replace('import { api, dateText }','import {Devices} from "./features";\nimport { api, dateText }')
s='import {SectionHelp} from "./Health";\nimport {subscriptionFacts} from "./helpGuide.mjs";\n'+s
assert s.count('if (error) return <p className="error">{error}</p>;') == 1
s=s.replace('if (error) return <p className="error">{error}</p>;', '''if (error) return <><SectionHelp section={id?"edit":"create"} facts="Нет ответа по выбранной записи."/><p className="error">{error}</p></>;''')
s=s.replace('if (!init) return <p className="hint">Загрузка…</p>;', '''if (!init) return <><SectionHelp section={id?"edit":"create"} facts="Загрузка записи."/><p className="hint">Загрузка…</p></>;''')
s=s.replace('<h2 className="name">Подписка создана</h2>','<SectionHelp section="create" operation="Получен ответ о создании подписки."/><h2 className="name">Подписка создана</h2>')
s=s.replace('<fieldset disabled={saving}>','''<SectionHelp section={current?"edit":"create"}
        facts={current?subscriptionFacts(current.status):"Новая подписка"}
        operation={saving?"Выполняется сохранение":error?"Проверьте результат перед повтором":message?"Изменения сохранены":"Форма открыта"}/>
      {current&&<Devices user={current}/>}<fieldset disabled={saving}>''')
a=s.index('{current ? (',s.index('<fieldset'));b=s.index('<label className="field">',a)
s=s[:a]+'{current ? null : ('+s[b:]
a=s.index('<label className="field">',s.index('<summary>Дополнительные настройки'))
b=s.index('</select>',s.index('name="reset"',a))
b=s.index('</label>',b)+len('</label>')
s='import {Choice} from "./Choice";\n'+s[:a]+'''<Choice title="Внешний сквад" name="external"
              value={fields.externalSquadUuid || ""} change={v=>change("externalSquadUuid",v||null)}
              options={[["","Не выбран"],...teams.external.map(t=>[t.uuid,t.name])]}/>
            <Choice title="Сброс трафика" name="reset" value={fields.trafficLimitStrategy}
              change={v=>change("trafficLimitStrategy",v)} options={Object.entries(resets)}/>'''+s[b:]
p.write_text(s)
