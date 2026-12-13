interface Window {
  Telegram?: {WebApp?: {
    platform?:string;initData?:string;initDataUnsafe?:{start_param?:string;query_id?:string};
    themeParams?:{bg_color?:string};colorScheme?:string;
    isVersionAtLeast:(min:string)=>boolean;
    viewportStableHeight?:number;viewportHeight?:number;
    safeAreaInset?:Record<string,number>;contentSafeAreaInset?:Record<string,number>;
    setBackgroundColor:(v:string)=>void;setHeaderColor:(v:string)=>void;setBottomBarColor?:(v:string)=>void;
    onEvent:(event:string,handler:()=>void)=>void;offEvent?:(event:string,handler:()=>void)=>void;
    HapticFeedback?:{selectionChanged:()=>void;impactOccurred:(type:string)=>void;notificationOccurred:(type:string)=>void};
    BackButton?:{show:()=>void;hide:()=>void;onClick:(fn:()=>void)=>void;offClick?:(fn:()=>void)=>void};
    openLink:(url:string)=>void;sendData:(payload:string)=>void;ready:()=>void;expand:()=>void;disableVerticalSwipes:()=>void;
  }};
  SpeechRecognition?: new()=>Dictation;
  webkitSpeechRecognition?: new()=>Dictation;
}
interface Dictation {
  lang:string;interimResults:boolean;continuous:boolean;start:()=>void;stop:()=>void;abort:()=>void;
  onstart:()=>void;onerror:()=>void;onend:()=>void;
  onresult:(event:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void;
}
interface HTMLElement { renderKey?:string; }

declare const Panel: typeof import('./core.js');
