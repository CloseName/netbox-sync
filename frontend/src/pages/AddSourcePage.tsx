import {ProviderIcon} from '../ui/ProviderIcon';
import {exactTime} from '../ui/format';
import {readSourceDraft,saveSourceDraft} from '../ui/sourceDraft';
import {usePrincipal} from '../AuthGate';
import {LifecycleResolution} from '../components/LifecycleResolution';
import {SourceIdentityRecords} from '../components/SourceIdentityRecords';
import {RegistrationContinuation} from '../components/RegistrationContinuation';
import {SourceRecovery} from '../components/SourceRecovery';
import {useFormValidation} from '../ui/formValidation';
import {CredentialField} from '../components/CredentialField';
import {authRequest,usePermission} from '../AuthGate';
import {useTeams} from '../components/SourceTeams';
import {RegistrationFailure,HostRegistrationFailure,hostRegistrationMessages} from '../api/onboarding';
import {updateTokenUser} from '../ui/proxmoxToken';
import {SourcePlacement} from '../components/SourcePlacement';
import type {Placement} from '../components/SourcePlacement';
import type {SourcePreview} from '../api/onboarding';

import {OperationFeedback} from "../ui/OperationFeedback";
import {tr} from "../ui/i18n";
import {useLanguage} from "../ui/language";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  cancelOnboarding,
  registerSource,
  SourceIdReservedError,
  SourceConnectionError,
  connectionMessages,
  inspectConnection,
  reviewPlacement,
  checkDestination,
  CatalogFailure,
} from "../api/onboarding";

import type { Source } from "../api/sources";

import {SelectelWizard} from './SelectelWizard';
import { Link, useNavigate, useSearchParams, useBlocker } from "react-router-dom";
import { PageHeader } from "../ui/primitives";
import { sourcePath } from "../ui/routes";
// In-memory non-secret draft survives an auth-boundary remount; no token or password.
let remembered: {owner:string;type:'proxmox'|'esxi';connection:{address:string;verify_ssl:boolean;port:number};draft:Placement;preview:SourcePreview|null;uncertain:boolean}|null=null;
export function AddSourcePage() {
  const owner=usePrincipal()?.principal_id;
  const [saved]=useState(()=>readSourceDraft(owner));
  const memory=remembered?.owner===owner?remembered:null;
  const [language] = useLanguage();
  const validation=useFormValidation(language);
  const t = (en: string, ru: string) => language === "ru" ? ru : en;
  const [type, setType] = useState<"proxmox" | "esxi">(memory?.type??saved?.type??"proxmox");
  const [access,setAccess]=useState<'existing'|'local'|'domain'>('existing');
  const managed=access!=='existing';
  const [connection, setConnection] = useState(memory?.connection??saved?.connection??{
    address: "",
    port: 8006,
    verify_ssl: true,
  });
  const [token, setToken] = useState("");
  const [preview,setPreview]=useState<SourcePreview|null>(memory?.preview??null);
  const [review,setReview]=useState(false);
  const [draft,setDraft]=useState<Placement>(memory?.draft??{source_instance:saved?.source_instance??'',name:saved?.name??'',registration_id:saved?.registration_id,interval:600,saved_site_id:saved?.site_id,references:{},host_types:{}});
  const [busy, setBusy] = useState(false);
  const [busyAction,setBusyAction]=useState<'connection'|'address'|'placement'|'registration'|'reconcile'|'recovery'>('connection');
  const inFlight = useRef(false); const [started,setStarted]=useState(0);
  const [error, setError] = useState("");
  const [legacyReview,setLegacyReview]=useState(false);
  const [existingSource,setExistingSource]=useState<string|null>(null);
  const [hostConflicts,setHostConflicts]=useState<import('../api/onboarding').HostConflict[]>([]);
  const [removedSource,setRemovedSource]=useState(false),[recoveryGeneration,setRecoveryGeneration]=useState(0),[restored,setRestored]=useState(false);
  const sourceForm=useRef<HTMLFormElement>(null);
  const canSelectel=usePermission('bootstrap.manage');
  const canRecover=usePermission('source.remove');
  const [notice,setNotice]=useState('');
  const [connectionCode,setConnectionCode]=useState<keyof typeof connectionMessages|null>(null);
  const [identity,setIdentity]=useState({user:'',token:'',edited:false,parsed:false});
  const [expiresAt,setExpiresAt]=useState<number|null>(null);
  const [uncertain,setUncertain]=useState(memory?.uncertain??saved?.uncertain??false);
  const [created, setCreated] = useState<Source | null>(null);

  const navigate=useNavigate(),[params,setParams]=useSearchParams();
  const canAssignTeam=usePermission('source.configure');
  const teams=useTeams(),[team,setTeam]=useState(''),[teamSearch,setTeamSearch]=useState('');
  const [teamUnconfirmed,setTeamUnconfirmed]=useState(false);
  const [showSecret,setShowSecret]=useState(false);
  const [hasSecret,setHasSecret]=useState(false);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const requested=Number(params.get('step')||1);
  const step=Math.min([1,2,3].includes(requested)?requested:1, token?(review?3:2):1);
  const cloud=canSelectel&&params.get('provider')==='selectel';
  const [cloudDirty,setCloudDirty]=useState(false);
  const [cloudBusy,setCloudBusy]=useState(false);
  const [connected,setConnected]=useState('');

  const dirty=!connected&&!!(cloudDirty||connection.address||identity.user||identity.token||hasSecret||draft.name);
  const blocker=useBlocker(({nextLocation})=>cloudBusy||dirty&&!created&&nextLocation.pathname!=='/sources/add');
  useEffect(()=>{if(connected)navigate('/sources/selectel#account-'+connected,{replace:true});},[connected,navigate]);
  const exitDialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(blocker.state==='blocked')exitDialog.current?.showModal();else exitDialog.current?.close();},[blocker.state]);
  useEffect(()=>{const leave=(event:BeforeUnloadEvent)=>{if(dirty&&!created){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',leave);return()=>window.removeEventListener('beforeunload',leave);},[dirty,created]);
  const go=(next:number)=>setParams({step:String(next)});
  useEffect(() => { window.scrollTo(0, 0); }, [step, cloud]);
  function invalidate(){setRecoveryGeneration(value=>value+1);if(token)void cancelOnboarding(token).catch(()=>{});setToken('');setReview(false);setExpiresAt(null);}
  useEffect(()=>{if(created){remembered=null;saveSourceDraft(owner,null);navigate(restored?sourcePath(created.source_instance):'/sources',{replace:true,state:{addedSource:{name:created.name,id:created.source_instance,teamUnconfirmed}}});}},[created,navigate,teamUnconfirmed,restored]);
  useEffect(()=>{remembered=created?null:{owner:owner??'',type,connection,draft,preview,uncertain};
    saveSourceDraft(owner,created?null:{type,connection:{address:connection.address,port:connection.port,verify_ssl:connection.verify_ssl},name:draft.name,source_instance:draft.source_instance,registration_id:draft.registration_id,site_id:draft.references.site?.id??draft.saved_site_id,uncertain});
  },[owner,type,connection,draft,preview,created,uncertain]);
  const workspace = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!error && !token && !created) return;
    const target = workspace.current?.querySelector<HTMLElement>(
      error ? '[role="alert"]' : created ? "h1" : "form h2, form legend",
    );
    if (target) {
      target.tabIndex = -1;
      target.focus();
    }
  }, [error, token, created, step]);
  async function checkAddress(){
    if(inFlight.current)return;inFlight.current=true;setStarted(Date.now());setBusyAction('address');setBusy(true);setError('');setNotice('');setConnectionCode(null);
    try{await checkDestination({source_type:type,address:connection.address,port:connection.port});setNotice(t('Address allowed','Адрес разрешён'));}
    catch(failure){if(failure instanceof SourceConnectionError)setConnectionCode(failure.code);setError(failure instanceof SourceConnectionError?connectionMessages[failure.code][language==='ru'?1:0]:t('Address could not be checked. No credentials were sent.','Адрес не удалось проверить. Учётные данные не отправлялись.'));}
    finally{inFlight.current=false;setBusy(false);}
  }

  async function test(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if(token){go(2);return;}
    if(!validation.validate(event.currentTarget))return;
    inFlight.current=true; setStarted(Date.now());setBusyAction('connection');
    setExistingSource(null);setHostConflicts([]);setRemovedSource(false);
    const form = event.currentTarget;
    const data = new FormData(form);
    if(managed) {
      const input = form.elements.namedItem("secret") as HTMLInputElement;
      input.value=""; setHasSecret(false); setShowSecret(false);
    }
    setBusy(true);
    setError(""); setExistingSource(null); setConnectionCode(null);
    try {
      const result = await inspectConnection({
        source_type: type,
        ...connection,
        username: String(data.get("username")),
        secret: String(data.get("secret")),
        ...(access!=='existing' ? {admin_mode:access,realm:String(data.get("realm")??"")} : type === "proxmox"
          ? { token_id: String(data.get("token_id")) }
          : {}),
      }, source => mounted.current && window.confirm(t(
        `Managed account for ${source} already exists on ${connection.address}. Replace its ${type==='esxi'?'password':'inventory API token'} and reconnect? The old credential will stop working.`,
        `На ${connection.address} уже есть сервисная учётная запись ${source}. Заменить ${type==='esxi'?'пароль':'API-токен inventory'} и подключиться? Старые реквизиты перестанут действовать.`
      )));
      if(!mounted.current){void cancelOnboarding(result.onboarding_token).catch(()=>{});return;}
      const secret=form.elements.namedItem('secret') as HTMLInputElement|null;if(secret)secret.value='';setHasSecret(false);setShowSecret(false);
      go(2);
      setExpiresAt(Number.isFinite(result.expires_in_seconds)?Date.now()+result.expires_in_seconds!*1000:null);setToken(result.onboarding_token);setPreview(result.preview);setReview(false);
      setDraft(d=>({...d,source_instance:managed?result.suggested_source_instance:d.source_instance||result.suggested_source_instance,name:d.name||result.preview.name||connection.address,host_types:Object.fromEntries(Object.entries(d.host_types).filter(([id])=>result.preview.hosts.some(h=>h.id===id&&preview?.hosts.some(old=>old.id===id&&old.model===h.model&&old.manufacturer===h.manufacturer))))}));
    } catch (failure) {
      if(failure instanceof HostRegistrationFailure){setLegacyReview(['HOST_REGISTRY_REVIEW_REQUIRED','HOST_SOURCE_ARCHIVE_REQUIRED','HOST_ARCHIVE_RECHECK_REQUIRED'].includes(failure.code));setHostConflicts(failure.conflicts);setExistingSource(failure.source);setRemovedSource(failure.code==='HOST_SOURCE_REMOVED');}
      if(failure instanceof SourceConnectionError)setConnectionCode(failure.code);
      setError(
        failure instanceof HostRegistrationFailure ? hostRegistrationMessages[failure.code][language==='ru'?1:0] :
        failure instanceof SourceConnectionError ? connectionMessages[failure.code][language === 'ru' ? 1 : 0] :
        t("Connection check did not complete. Your fields are retained; nothing was registered.", "Проверка подключения не завершена. Поля сохранены; источник не зарегистрирован."),
      );
    } finally {
      inFlight.current=false; setBusy(false);
    }
  }

  async function reviewRegistration(){
    if(!draft.resolution_ready||draft.resolution_name!==draft.name||draft.resolution_site!==draft.references.site?.id){setError(t("Wait for the NetBox parameter check and resolve the listed issues.","Дождитесь проверки параметров NetBox и устраните указанные замечания."));return;}
    if(inFlight.current)return;
    const cluster=draft.references.cluster,site=draft.references.site,kind=draft.references.cluster_type;
    if(!draft.create_cluster&&cluster?.name!==draft.name.trim()){setError(t('Choose a compatible cluster with the same name as this source.','Выберите совместимый кластер с тем же именем, что у источника.'));return;}
    if(!draft.create_cluster&&(cluster?.scope_type!=='dcim.site'||cluster.scope_id!==site?.id||cluster.type?.id!==kind?.id)){
      setError(t('Cluster: choose the selected site scope and cluster type.','Кластер: выберите привязку к выбранной площадке и соответствующий тип кластера.'));return;
    }
    inFlight.current=true;setStarted(Date.now());setBusyAction('placement');setBusy(true);setError('');
    try{await reviewPlacement(token,draft.references,draft.host_types,!!draft.create_cluster);setReview(true);go(3);}
    catch(failure){if(failure instanceof RegistrationFailure&&['ONBOARDING_TOKEN_INVALID','PROBE_RECEIPT_INVALID'].includes(failure.code)){invalidate();go(1);setError(t('The connection check expired or is no longer valid. Re-enter the secret and continue; your placement is retained.','Проверка подключения истекла или больше не действует. Введите секрет и продолжите; размещение сохранено.'));return;}setError(failure instanceof CatalogFailure&&failure.code==='CATALOG_CLUSTER_SCOPE_MISMATCH'?t('Cluster: its site or type changed. Select a compatible cluster.','Кластер: площадка или тип изменились. Выберите совместимый кластер.'):t('Placement could not be verified. Your selections are retained.','Размещение не удалось проверить. Ваш выбор сохранён.'));}
    finally{inFlight.current=false;setBusy(false);}
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (uncertain || !review || step!==3) return;
    inFlight.current=true; setStarted(Date.now());setBusyAction('registration');
    let selectionRejected=false;
    setBusy(true);
    setError(""); setExistingSource(null); setConnectionCode(null);
    try {
      const refs=draft.references;const firstType=Object.values(draft.host_types)[0];
      const metadata={source_instance:draft.source_instance,name:draft.name,site_slug:refs.site.slug,
        cluster_name:draft.create_cluster?draft.name:refs.cluster.name,platform_slug:refs.platform.slug,device_role_slug:refs.device_role.slug,
        device_type_slug:firstType.slug,cluster_type_slug:refs.cluster_type.slug,references:refs,host_types:draft.host_types};
      const result = await registerSource({
        ...metadata,
        retained_digest:draft.retained_digest,automatic_placement:true,create_cluster:!!draft.create_cluster,registration_id:draft.registration_id,
        source_type: type,
        ...connection,
        onboarding_token: token,
        sync_interval_seconds: 600,
        confirm_sync_disabled: true,
      });
      if(team&&canAssignTeam&&teams.data){try{await authRequest('teams',{operation:'assign',revision:teams.data.revision,source_instance:result.source_instance,team_id:team});}catch{setTeamUnconfirmed(true);}}
      setCreated(result);
    } catch (failure) {
      if(failure instanceof HostRegistrationFailure){setLegacyReview(['HOST_REGISTRY_REVIEW_REQUIRED','HOST_SOURCE_ARCHIVE_REQUIRED','HOST_ARCHIVE_RECHECK_REQUIRED'].includes(failure.code));setHostConflicts(failure.conflicts);setExistingSource(failure.source);setRemovedSource(failure.code==='HOST_SOURCE_REMOVED');selectionRejected=true;setReview(false);}
      if(failure instanceof CatalogFailure){selectionRejected=true;setReview(false);}
      if(failure instanceof RegistrationFailure&&failure.uncertain){selectionRejected=true;setUncertain(true);}

      setError(
        failure instanceof HostRegistrationFailure?hostRegistrationMessages[failure.code][language==='ru'?1:0]:
        failure instanceof RegistrationFailure?failure.code==='REGISTRATION_CLUSTER_RETAINED'?t('The cluster was created, but adding the source is not confirmed. Check the saved source before retrying; the cluster is retained.','Кластер создан, но добавление источника не подтверждено. Перед повтором проверьте сохранённый источник; кластер оставлен.'):failure.uncertain?t('Registration has not finished. The server checks the result automatically. Your choices are retained.','Добавление ещё не завершено. Сервер проверяет результат автоматически. Ваш выбор сохранён.'):t('The connection check or session is no longer valid. Sign in if needed, re-enter credentials and repeat the check; your placement choices are retained.','Проверка подключения или сеанс больше не действуют. При необходимости войдите, повторно введите данные доступа и выполните проверку; выбранное размещение сохранено.'):
        failure instanceof CatalogFailure&&failure.code==='CATALOG_PERMISSION_DENIED'?t('NetBox refused the required permission. Ask an administrator to check the configured NetBox access; no source was registered.','NetBox отказал в необходимом праве. Попросите администратора проверить настроенный доступ к NetBox; источник не зарегистрирован.'):
        failure instanceof CatalogFailure?t('NetBox selection changed or could not be verified. Refresh the lists and review the site, cluster and host device types; nothing was registered.','Выбор NetBox изменился или не прошёл проверку. Обновите списки, проверьте площадку, кластер и типы устройств хостов; источник не зарегистрирован.'):
        failure instanceof SourceIdReservedError ? failure.message :
        "Registration failed or outcome is uncertain. Ask the operator before retrying.",
      );
    } finally {
      if(!selectionRejected)setToken("");
      inFlight.current=false; setBusy(false);
    }
  }

  function chooseProvider(nextType:typeof type){
    if(busy||nextType===type)return;
    invalidate();
    sourceForm.current?.reset();
    setHasSecret(false);setShowSecret(false);
    setAccess('existing');setType(nextType);setIdentity({user:'',token:'',edited:false,parsed:false});
    setDraft(d=>({...d,references:Object.fromEntries(d.references.site?[['site',d.references.site]]:[]),host_types:{}}));
    setConnection(c=>({...c,port:nextType==='proxmox'?8006:443}));
  }
  return (
    <main className="add-source-workspace" ref={workspace}>
      <PageHeader
          title={t('Add source','Добавление источника')}
      />
      {step===1&&<div className="provider-picker">
        {(['esxi','proxmox'] as const).map(provider=>{
          const name=provider==='esxi'?'VMware ESXi':'Proxmox VE';
          return !cloud&&provider===type?<label key={provider} className="chosen">
            <ProviderIcon provider={provider}/><span aria-hidden="true">{name}</span>
            <select aria-label={tr("Source type")} disabled={busy} value={type} onChange={event=>chooseProvider(event.target.value as typeof type)}>
              <option value="proxmox">Proxmox VE</option>
              <option value="esxi">VMware ESXi</option>
            </select>
          </label>:<button key={provider} type="button" disabled={busy||cloudBusy} onClick={()=>{
            if(cloud)setParams({});
            if(provider!==type)chooseProvider(provider);
          }}>
            <ProviderIcon provider={provider}/>{name}
          </button>
        })}
        {canSelectel&&<button type="button" className={cloud?'chosen':''} aria-pressed={cloud}
          disabled={busy||cloudBusy} onClick={()=>{if(!cloud)setParams({provider:'selectel'})}}><ProviderIcon provider="selectel"/>Selectel</button>}
      </div>}
      {canSelectel&&(cloud||cloudDirty)&&<div hidden={!cloud}><SelectelWizard busy={cloudBusy} lock={setCloudBusy} dirty={setCloudDirty} done={setConnected} cancel={()=>navigate('/sources')}/></div>}
      {!cloud&&<>
      <nav className="wizard-steps"  aria-label={t('Source setup steps','Шаги добавления источника')}>
        {[t('Connection','Подключение'),t('Placement in NetBox','Размещение в NetBox'),t('Review','Проверка')].map((label,i)=><button type="button" key={i} aria-current={step===i+1?'step':undefined} disabled={busy||i+1>(token?(review?3:2):1)} onClick={()=>go(i+1)}><span>{i+1}</span>{label}</button>)}
      </nav></>}
      <dialog ref={exitDialog} onCancel={event=>{event.preventDefault();if(blocker.state==='blocked')blocker.reset();}}>
        <h2>{t('Your entered data will be lost','Введённые данные будут потеряны')}</h2>
        <div className="page-actions"><button autoFocus type="button" onClick={()=>{if(blocker.state==='blocked')blocker.reset();}}>{t('Stay','Остаться')}</button><button type="button" onClick={()=>{remembered=null;saveSourceDraft(owner,null);if(token)void cancelOnboarding(token).catch(()=>{});if(blocker.state==='blocked')blocker.proceed();}}>{t('Leave','Выйти')}</button></div>
      </dialog>
      {!cloud&&<>
      <RegistrationContinuation key={String(uncertain)} language={language} done={setCreated} focusAttempt={uncertain&&draft.registration_id?{source:draft.source_instance,operation:draft.registration_id}:undefined}/>
      {step!==1&&validation.summary}
      {error&&canRecover&&hostConflicts.length>0&&<SourceIdentityRecords key={hostConflicts[0].source_instance} source={hostConflicts[0].source_instance}/>}
      {error&&hostConflicts.length>0&&<section aria-label={t('Conflicting source records','Конфликтующие записи источников')}>
        <p>{t('Recorded identity matches do not prove that the physical servers are identical. Review ownership and history before recovery.','Совпадение сохранённого идентификатора не доказывает тождество физических серверов. Перед восстановлением проверьте принадлежность и историю.')}</p>
        <ul>{hostConflicts.map(row=><li key={row.source_instance}><code>{row.source_instance}</code> — {row.state==='REMOVED'?t('Removed; history retained','Удалён; история сохранена'):<Link to={sourcePath(row.source_instance)}>{t('Registered source','Зарегистрированный источник')}</Link>} {canRecover&&row.state==='REMOVED'&&<button type="button" disabled={busy} onClick={()=>{setExistingSource(row.source_instance);setRemovedSource(true);setRecoveryGeneration(v=>v+1);}}>{t('Review recovery of this record','Проверить восстановление этой записи')}</button>}</li>)}</ul>
      </section>}
      {error&&existingSource&&legacyReview&&<LifecycleResolution key={existingSource} source={existingSource}/>}
      {error&&existingSource&&!removedSource&&<p><Link to={sourcePath(existingSource)}>{t('Open existing source','Открыть существующий источник')}</Link></p>}
      {step>1&&expiresAt&&<p className="muted">{t('Connection check valid until: ','Проверка подключения действует до: ')}{exactTime(new Date(expiresAt).toISOString())}</p>}
      {notice&&step!==1&&<p role="status">{notice}</p>}
      {error&&!connectionCode&&<div role="alert" tabIndex={-1} className="source-error">
       {Object.values(hostRegistrationMessages).find(messages=>messages.includes(error))?.[language==='ru'?1:0]??tr(error)}
      </div>}
      {canRecover&&removedSource&&existingSource&&type==='esxi'&&<SourceRecovery key={existingSource+':'+recoveryGeneration} source={existingSource}
        readCredentials={()=>{const form=sourceForm.current;if(!form||!validation.validate(form))return null;
          const data=new FormData(form);
          if(managed){
            const input=form.elements.namedItem('secret') as HTMLInputElement;
            input.value='';setHasSecret(false);
          }
          return {source_type:'esxi',...connection,username:String(data.get('username')),secret:String(data.get('secret')),
            ...(access==='existing'?{}:{admin_mode:access,realm:String(data.get('realm')??'')})};}}
        clearSecret={()=>{const input=sourceForm.current?.elements.namedItem('secret') as HTMLInputElement|null;if(input)input.value='';setHasSecret(false);setShowSecret(false);}}
        busyChanged={value=>{setBusyAction('recovery');setBusy(value);}}
        done={source=>{setRestored(true);setCreated(source);}}/>}
      {step!==1&&busy && <OperationFeedback operation={{connection:t('Checking connection and reading host information','Проверяем подключение и получаем сведения о хостах'),address:t('Checking destination','Проверяем адрес'),placement:t('Checking placement','Проверяем размещение'),registration:t('Registering source','Регистрация источника'),reconcile:t('Checking registration result','Проверяем результат добавления'),recovery:t('Source recovery in progress','Восстановление источника')}[busyAction]} phase="sending" started={started}/>}
      {step===1 ? (
        <form ref={sourceForm} noValidate onSubmit={test} onChangeCapture={()=>{invalidate();validation.clear();if(connectionCode){setConnectionCode(null);setError('')}setNotice('')}} className="source-form wizard-form connection-step" autoComplete="off">
          <fieldset disabled={busy} aria-busy={busy}>


            <div className="form-grid endpoint-grid">
              <label>
                {t("Server address","Адрес сервера")}<input
                  required
                  value={connection.address}
                  pattern="[^/@%?#:\\\\ ]+"
                  onChange={(event) =>
                    setConnection({
                      ...connection,
                      address: event.target.value,
                    })
                  }
                />
              </label>
            <label>{t('HTTPS port', 'Порт HTTPS')}
              <input type="number" min={1} max={65535} step={1} required value={connection.port || ''}
                onChange={event=>setConnection({...connection,port:Number(event.target.value)})}/>
            </label>
            </div>
            <div className="endpoint-tools"><button className="plain" type="button" disabled={busy||!connection.address} onClick={()=>void checkAddress()}>{t('Check address','Проверить адрес')}</button>
             {notice&&<span role="status">{notice}</span>}
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={connection.verify_ssl}
                onChange={(event) =>
                  setConnection({
                    ...connection,
                    verify_ssl: event.target.checked,
                  })
                }
              />{" "}
              {tr("Verify TLS certificate")}{" "}</label>
            </div><h2>{t('Source credentials','Доступ к источнику')}</h2>
            <div className="account-methods" role="group" aria-label={t('Sign in with','Способ входа')}>
              {(['local','domain','existing'] as const).map(mode=><button type="button" key={mode} aria-pressed={access===mode}
               onClick={()=>{
                if(access===mode)return;
                invalidate();
                setAccess(mode);
                setIdentity({user:'',token:'',edited:false,parsed:false});
                setHasSecret(false);setShowSecret(false);
                if(mode!=='existing')setConnection(c=>({...c,verify_ssl:true}));
              }}>
                {mode==='existing'?t('Existing collector','Уже есть доступ для сбора'):mode==='domain'?'LDAP / AD':t('Local administrator','Локальная')}
              </button>)}
            </div>
            {managed ? <div key={access} className="form-grid credential-grid">
              <p>{t('A one-time administrator login creates a read-only account. Verified TLS required.',
                'Вход администратора однократный. Создадим УЗ только для чтения. Требуется проверка TLS.')}</p>
              {access==='domain'?<label>{type==='esxi'?'AD domain':'LDAP / AD realm'}<input name="realm" required /></label>
                :type==='proxmox'&&<label>Realm<select name="realm"><option value="pam">PAM</option><option value="pve">PVE</option></select></label>}
              <label>{t('Administrator login','Логин администратора')}<input name="username" required autoComplete="off"/></label>
              <label>{tr("Password")}<input name="secret" type="password" required autoComplete="new-password" onChange={e=>setHasSecret(!!e.target.value)}/></label>
            </div> : (<div className="form-grid credential-grid">
              <div>
                <CredentialField label={type === "proxmox" ? tr("Token user (user@realm)") : tr("Username")} autoComplete="section-source-access username" name="username" required value={identity.user} onChange={e=>setIdentity(old=>type==='proxmox'?updateTokenUser(old,e.target.value):{...old,user:e.target.value})} />
                {type==="proxmox"&&<small>{t("Format: user@realm or user@realm!token","Формат user@realm или user@realm!token")}</small>}
              </div>
              {type === "proxmox" && (
                <label>
                  {tr("Token name (without user prefix)")}{" "}<input name="token_id" required value={identity.token} onChange={e=>setIdentity(old=>({...old,token:e.target.value,edited:true,parsed:false}))} />
                {identity.parsed&&<small>{t('Check the extracted token name.','Проверь имя токена.')}</small>}
                </label>
              )}
              <div>
                <CredentialField label={type === "proxmox" ? tr("Token secret") : tr("Password")} secret visible={showSecret} onVisibilityChange={setShowSecret}
                  name="secret"
                  onChange={event=>setHasSecret(!!event.target.value)}
                  required={!token}
                  autoComplete="section-source-access new-password"
                />

              </div>
            </div>)}
            <div className="connection-feedback">
              {validation.summary}
              {error&&connectionCode&&<ConnectionNotice code={connectionCode} language={language}/>}
              {busy && <OperationFeedback operation={{connection:t('Checking connection and reading host information','Проверяем подключение и получаем сведения о хостах'),address:t('Checking destination','Проверяем адрес'),placement:t('Checking placement','Проверяем размещение'),registration:t('Registering source','Регистрация источника'),reconcile:t('Checking registration result','Проверяем результат добавления'),recovery:t('Source recovery in progress','Восстановление источника')}[busyAction]} phase="sending" started={started}/>}
            </div>
            <div className="step-actions"><button type="button" onClick={()=>navigate('/sources')}>{t('Cancel','Отмена')}</button>
            <button className="primary" disabled={busy||(managed&&!connection.verify_ssl)}>
              {busy?tr('Testing…'):t('Continue','Продолжить')} <span aria-hidden="true">→</span>
            </button></div>
            <details className="mini-access"><summary>{t('Prepare local access','Как подготовить локальный доступ')}</summary>
              {type==='esxi'?<ol><li>{t('In ESXi Host Client open Manage → Security & users → Users.','В ESXi Host Client открой Управление → Безопасность и пользователи → Пользователи.')}</li>
               <li>{t('Add a local user. In host permissions assign Read-only and propagate to children.','Создай пользователя. В разрешениях хоста назначь Read-only с наследованием.')}</li>
               <li>{t('Choose Existing collector and enter the login and password.','Выбери «Уже есть доступ для сбора» и введи логин и пароль.')}</li></ol>:
               <ol><li>{t('Under Datacenter → Permissions → Users create netbox-sync in the PVE realm.','В Datacenter → Permissions → Users создай netbox-sync в области PVE.')}</li>
               <li>{t('Create an API token with privilege separation. Save its secret once.','Создай API-токен с разделением прав. Сохрани секрет при создании.')}</li>
               <li>{t('Grant Sys.Audit, VM.Audit and Datastore.Audit to both the user and token on / with propagation.','Дай пользователю и токену права Sys.Audit, VM.Audit и Datastore.Audit на / с наследованием.')}</li></ol>}
            </details>
          </fieldset>
        </form>
      ) : (
        <form noValidate onSubmit={register} className="source-form wizard-form">
          {managed&&token&&<p role="status">{t('Read-only access verified. Confirm placement to add the host.',
            'Доступ сервисной учётной записи проверен. Подтверди размещение для добавления хоста.')}</p>}
          {preview&&step===2&&<fieldset disabled={busy}><SourcePlacement wizard receipt={token} preview={preview} draft={draft} setDraft={value=>{setDraft(value);setReview(false);}} language={language}/>
          {canAssignTeam&&<section className="wizard-section"><h2>{t('Team','Команда')}</h2>
            {teams.error&&<p role="alert">{t('Teams could not be loaded. You can add the source without a team.','Не удалось загрузить команды. Можно добавить источник без команды.')}</p>}
            <label>{t('Search teams','Поиск команд')}<input type="search" value={teamSearch} onChange={e=>setTeamSearch(e.target.value)}/></label>
            <label>{t('Assigned team','Назначенная команда')}<select value={team} onChange={e=>setTeam(e.target.value)}><option value="">{t('No team','Без команды')}</option>{Object.values(teams.data?.teams??{}).filter(row=>row.id===team||row.name.toLowerCase().includes(teamSearch.toLowerCase())).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          </section>}
          {Object.keys(draft.references).length!==(draft.create_cluster?4:5)||preview.hosts.some(h=>!draft.host_types[h.id])?<p role="status">{t('Resolve the NetBox parameter issues before continuing.','Для продолжения устраните замечания к параметрам NetBox.')}</p>:null}
          <div className="page-actions"><button type="button" disabled={busy} onClick={()=>go(1)}>{t("Back","Назад")}</button><button type="button" className="primary" disabled={busy} onClick={event=>{if(event.currentTarget.form&&validation.validate(event.currentTarget.form))void reviewRegistration();}}>{t('Continue','Продолжить')}</button></div></fieldset>}
          {step===3&&<fieldset disabled={busy}><legend>{t('Review and add','Проверка и добавление')}</legend>
          <h2>{draft.name}</h2><p>{connection.address} · {type==='esxi'?'VMware ESXi':'Proxmox VE'}</p><dl className="source-facts">{Object.entries(draft.references).map(([kind,row])=><div key={kind}><dt>{({site:t('Site','Площадка'),cluster:t('Cluster','Кластер'),platform:t('Platform','Платформа'),device_role:t('Device role','Роль устройства'),cluster_type:t('Cluster type','Тип кластера')} as Record<string,string>)[kind]}</dt><dd>{row.name}</dd></div>)}</dl>
          {preview?.hosts.map(h=><p key={h.id}>{h.name||h.id} → {draft.host_types[h.id]?.manufacturer?.name} / {draft.host_types[h.id]?.name}</p>)}
          {canAssignTeam&&<p>{t('Team','Команда')}: {team?teams.data?.teams[team]?.name:t('No team','Без команды')}</p>}
          {draft.retained_digest&&<p role="status">{t('Confirm transfer of the reviewed objects to this source. The archived connection stays closed.','Подтвердите передачу проверенных объектов этому источнику. Архивное подключение останется закрытым.')}</p>}
          {draft.create_cluster&&<p><strong>{t('Will create cluster: ','Будет создан кластер: ')}{draft.name}</strong></p>}
          <p>{t('The source will be added. VM synchronization will not start.','Источник будет добавлен. Синхронизация виртуальных машин не начнётся.')}</p>

            <p>{t('HTTPS port','Порт HTTPS')}: {connection.port}. {t('Change connection and re-test to edit.','Для изменения вернитесь к подключению и повторите проверку.')}</p>
            <p><strong>{t('Automatic synchronization','Автоматическая синхронизация')}: {t('Off','Выключена')}</strong></p>
            <p>{t('Enable a schedule explicitly in the source settings after registration.','Расписание можно явно включить в настройках источника после регистрации.')}</p>
            <div className="page-actions"><button type="button" onClick={()=>go(2)}>{t("Back","Назад")}</button>
            <button className="primary" disabled={busy||uncertain}>
              {busy ? tr("Registering…") : draft.retained_digest ? t("Confirm restoration","Подтвердить восстановление") : t("Add source","Добавить источник")}
            </button></div>
          </fieldset>}
        </form>
      )}
      </>}
    </main>
  );
}

function ConnectionNotice({code,language}:{code:keyof typeof connectionMessages;language:string}){
 const ru=language==='ru';
 const tips:Record<string,string[]> = {
  SOURCE_AUTH_FAILED:['Source rejected sign-in','Источник отклонил вход','Check the login, sign-in method and permissions.','Проверь логин, способ входа и права выбранной учётной записи.'],
  SOURCE_TLS_FAILED:['Certificate verification failed','Сертификат не прошёл проверку','Check the hostname and trusted certificate authority.','Сверь имя хоста и доверенный центр сертификации.'],
  SOURCE_CONNECTION_FAILED:['Source unavailable','Источник недоступен','Check DNS, network and HTTPS.','Проверь DNS, сеть и доступность HTTPS.'],
  SOURCE_DESTINATION_DENIED:['Address denied by policy','Адрес запрещён политикой','Check allowed addresses.','Проверь допустимые адреса.']
 };
 const tip=tips[code];
 const canPolicy=usePermission('policy.write');
 return <section role="alert" tabIndex={-1} className="source-error connection-notice">
  <strong>{tip?.[ru?1:0]??(ru?'Проверка не пройдена':'Check failed')}</strong>
  <p>{tip?.[ru?3:2]??connectionMessages[code][ru?1:0]}</p>
  {canPolicy&&code==='SOURCE_DESTINATION_DENIED'&&<Link to="/settings?section=destinations">{ru?'Допустимые адреса':'Allowed addresses'}</Link>}
  <details><summary>{ru?'Подробности':'Details'}</summary><code>{code}</code></details>
 </section>;
}
