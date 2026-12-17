/** Decorative topology from the Green sign-in screen. */
export function LoginArt() {
  return <svg className="login-art" viewBox="0 0 260 290" aria-hidden="true" focusable="false">
    <defs>
      <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
        <circle fill="#7fcbb1" cx="4" cy="4" r=".9" opacity=".48"/>
      </pattern>
      <linearGradient id="wire"><stop stopColor="#66e5db"/><stop offset="1" stopColor="#80e6a8"/></linearGradient>
    </defs>
    <rect width="260" height="290" fill="url(#dots)"/>
    <g fill="none" stroke="url(#wire)" strokeWidth="1.2" strokeLinejoin="round">
      <path d="M-25 190 96 120l42 24 150-87M-12 139l96 55 171-99 20 12M-16 99l58 34 107-62 125 73M132 273l165-95M-10 203l100 58 99-57 96 56"/>
      {[[46,120],[157,175],[224,82]].map(([x,y])=>
        <g key={x} transform={'translate('+x+' '+y+')'}>
          {[18,9,0].map(offset=><path key={offset} transform={'translate(0 '+offset+')'} d="M-27 0 0-15 27 0 0 15Z" fill="#123e35"/>)}
          <path d="M-7 0 0-4 7 0 0 4Z" fill="#aefad8"/>
        </g>)}
    </g>
  </svg>;
}
