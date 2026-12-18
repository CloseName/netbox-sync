import {useLocation} from 'react-router-dom';
import {NetBoxConnection} from '../BootstrapGate';
import {AuthenticationSettings} from './AuthenticationSettings';
import {DestinationPolicyPage} from './DestinationPolicyPage';
import {TeamsSettings} from './TeamsSettings';
import {SystemHealthPage} from './SystemHealthPage';
import {Link} from 'react-router-dom';
import {usePermission} from '../AuthGate';
import {useLanguage} from '../ui/language';
export function SettingsPage(){
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const identity=usePermission('identity.manage'),configure=usePermission('source.configure'),bootstrap=usePermission('bootstrap.manage'),policy=usePermission('identity.manage');
 const entries=[
  ...(bootstrap?[['/settings',t('NetBox connection','Подключение NetBox'),t('Address and service access','Адрес и служебный доступ')]]:[]),
  ...(identity?[['/settings?section=directory',t('Directory and access','Каталог и доступ'),t('LDAP and permitted groups','LDAP и разрешённые группы')]]:[]),
  ...(configure?[['/settings?section=teams',t('Teams','Команды'),t('Source ownership','Принадлежность источников')]]:[]),
  ...(policy?[['/settings?section=destinations',t('Source destinations','Допустимые адреса'),t('Rules for new connections','Правила новых подключений')]]:[]),
  ['/system',t('System health','Состояние системы'),t('Services and application readiness','Службы и готовность панели')],
 ];
 const {pathname,search}=useLocation();
 const section=new URLSearchParams(search).get('section');
 const target=pathname==='/system'?'/system':pathname==='/settings/netbox'?'/settings':
   section?'/settings?section='+section:entries[0][0];
 const allowed=entries.some(([url])=>url===target);
 return <div className="settings-workspace">
  <h1>{t('Settings','Настройки')}</h1>
  <div className="settings-layout">
   <nav aria-label={t('Settings sections','Разделы настроек')}>
    {entries.map(([url,title,note])=><Link className="settings-entry" key={url} to={url} title={note} aria-current={target===url?'page':undefined}>
     {title}{target===url&&<span aria-hidden="true">›</span>}
    </Link>)}
   </nav>
   <div className="settings-content">
    {!allowed?<p role="status">{t('You do not have permission to open this section.','У тебя нет прав для доступа к этому разделу.')}</p>
    :target==='/settings'?<main><NetBoxConnection/></main>
    :target==='/system'?<SystemHealthPage/>
    :target.endsWith('=teams')?<TeamsSettings/>
    :target.endsWith('=destinations')?<DestinationPolicyPage/>:<AuthenticationSettings/>}
   </div>
  </div>
 </div>;
}
