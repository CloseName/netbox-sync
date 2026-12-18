import {SettingsPage} from './pages/SettingsPage';
import {ProblemCount} from './ui/Workspace';
import {PfSensePage} from './pages/PfSensePage';
import {DirectoryUsersPage} from './pages/DirectoryUsersPage';
import {SessionControls,Permission,usePermission} from './AuthGate';
import {tr} from "./ui/i18n";
import {useLanguage} from "./ui/language";
import {Brand} from "./ui/Brand";
import { useEffect, useRef } from "react";
import {
  Navigate,
  Link,
  NavLink,
  Route,
  Routes,
  useLocation,
  useParams,
} from "react-router-dom";
import { SourcesPage } from "./pages/SourcesPage";
import { SelectelPage } from "./pages/SelectelPage";
import { SourcesListPage } from "./pages/SourcesListPage";
import { OverviewPage } from "./pages/OverviewPage";
import { RunsPage } from "./pages/RunsPage";
import { DiagnosticsPage } from "./pages/DiagnosticsPage";
import { AddSourcePage } from "./pages/AddSourcePage";
import { breadcrumbs } from "./ui/routes";
import { NavIcon } from "./ui/NavIcon";
function SourceRoute() {
  const { sourceInstance } = useParams();
  return <SourcesPage key={sourceInstance} />;
}
function RunRoute() {
  const { runId } = useParams();
  return <RunsPage key={runId ?? "list"} />;
}
function OverviewWorkspace(){
 const {hash}=useLocation();
 if(hash==='#diagnostics')return <Navigate replace to="/diagnostics"/>;
 if(hash==='#health')return <Navigate replace to="/system"/>;
 return <OverviewPage/>;
}

export function App() {
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = header.current;
    if (!element) return;
    const resize = () => document.documentElement.style.setProperty('--app-header-height', `${element.getBoundingClientRect().height}px`);
    const observer = new ResizeObserver(resize);
    observer.observe(element); resize();
    return () => observer.disconnect();
  }, []);
  const [language] = useLanguage();
  const manageIdentity = usePermission('identity.manage');
  const canBootstrap=usePermission("bootstrap.manage");
  const configureSources = usePermission('source.configure');
  const location = useLocation();


  const content = useRef<HTMLDivElement>(null);
  const crumbs = breadcrumbs(location.pathname);
  const sourceDetail = /^\/sources\/(?!(?:add|pfsense|selectel)(?:\/|$))[^/]+/.test(
    location.pathname,
  );
  useEffect(() => {
    if (!sourceDetail)
      document.title = `${tr(location.pathname==="/"?"Problems":breadcrumbs(location.pathname).at(-1)?.label ?? "NetBox Sync")} | NetBox Sync`;
  }, [location.pathname, sourceDetail, language]);
  useEffect(()=>{content.current?.focus();},[location.pathname]);
  return (
    <>
      <a className="skip-link" href="#content">
        {tr("Skip to content")}{" "}</a>
      <header className="app-header" ref={header}>
        <Link className="app-brand" to="/">
          <Brand />
        </Link>
        <SessionControls/>
        <span className="version">NetBox Sync · v1.0 RC2</span>
      </header>
      <div className="app-layout">
        <nav
          id="primary-nav"
          aria-label={tr("Main navigation")}
          className="sidebar"
        >
          <NavLink to="/" end aria-current="page" className={location.pathname==='/diagnostics'?'active':''}>
            <NavIcon path="/"/>{tr('Problems')}<ProblemCount/>
          </NavLink>
          <NavLink to="/sources"><NavIcon path="/sources"/>{tr('Sources')}</NavLink>
          <NavLink to="/runs"><NavIcon path="/runs"/>{language==='ru'?'Запуски':'Runs'}</NavLink>
          {(manageIdentity||configureSources||canBootstrap)&&<div className="nav-administration">
            {manageIdentity&&<NavLink to="/users"><NavIcon path="/users"/>{language==='ru'?'Пользователи':'Users'}</NavLink>}
            <NavLink to="/settings" className={location.pathname==='/system'?'active':''}><NavIcon path="/settings"/>{tr('Settings')}</NavLink>
          </div>}
        </nav>
        <div className="app-content" id="content" ref={content} tabIndex={-1}>
          {!sourceDetail && crumbs.length>1 && !location.pathname.startsWith('/settings') && (
            <nav aria-label={tr("Breadcrumb")}>
              <ol className="breadcrumbs">
                {crumbs.map((crumb, i) => (
                  <li key={crumb.to}>
                    {i === crumbs.length - 1 ? (
                      <span aria-current="page">{tr(crumb.label)}</span>
                    ) : (
                      <Link to={crumb.to}>{tr(crumb.label)}</Link>
                    )}
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <Routes>
            <Route path="/" element={<OverviewWorkspace/>} />
            <Route path="/sources" element={<SourcesListPage />} />
            <Route path="/sources/pfsense" element={<PfSensePage/>} />
            <Route path="/sources/selectel" element={<Permission permission="bootstrap.manage"><SelectelPage/></Permission>} />
            <Route path="/sources/add" element={<Permission permission="source.register"><AddSourcePage /></Permission>} />
            <Route
              path="/sources/:sourceInstance/*"
              element={<SourceRoute />}
            />
            <Route path="/runs" element={<RunRoute />} />
            <Route path="/runs/:runId" element={<RunRoute />} />
            <Route path="/users" element={<Permission permission="identity.manage"><DirectoryUsersPage/></Permission>}/>
            <Route path="/settings" element={<SettingsPage/>}/>
            <Route path="/settings/netbox" element={<Permission permission="bootstrap.manage"><SettingsPage/></Permission>}/>
            <Route path="/policy" element={<Navigate replace to="/settings?section=destinations"/>} />
            <Route path="/system" element={<SettingsPage/>}/>
            <Route path="/diagnostics" element={<DiagnosticsPage/>} />
            <Route
              path="*"
              element={
                <main>
                  <h1>{tr("Page not found")}{" "}</h1>
                  <Link to="/">{tr("Open Overview")}{" "}</Link>
                </main>
              }
            />
          </Routes>
        </div>
      </div>
    </>
  );
}
