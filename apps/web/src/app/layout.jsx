import React, { Suspense } from 'react';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import { App as AntdApp, ConfigProvider } from 'antd';
import { AuthProvider } from '../context/AuthContext';
import { StatusProvider } from '../context/StatusContext';
import NavProgress from '../components/NavProgress';
import BootLoader from '../components/BootLoader';
import GlobalErrorListeners from '../components/GlobalErrorListeners';
import NetworkStatusBar from '../components/NetworkStatusBar';
import NotificationBridge from '../components/NotificationBridge';
import './globals.css';

export const metadata = {
  title: 'AI Powered Social Hub | Multi-Tenant WhatsApp & Template Studio',
  description:
    'Multi-tenant SaaS for WhatsApp campaigns, dynamic fields, interactive template placement, and personalized PDF generation.',
};

export default function RootLayout({ children }) {
  const apiBase = String(process.env.NEXT_PUBLIC_API_BASE_URL || '').trim();
  const apiOrigin = /^https?:\/\//i.test(apiBase) ? apiBase.replace(/\/api\/v1\/?$/i, '').replace(/\/+$/, '') : null;

  return (
    <html lang="en">
      {apiOrigin && (
        <head>
          <link rel="preconnect" href={apiOrigin} crossOrigin="anonymous" />
          <link rel="dns-prefetch" href={apiOrigin} />
        </head>
      )}
      <body>
        <div id="sh-boot-loader" className="neu-loader-screen" aria-hidden="true">
          <div className="neu-loader-card">
            <div className="te-wrap te-lg te-wander">
              <div className="te-button">
                <div className="te-lid" />
                <div className="te-pupil" suppressHydrationWarning />
              </div>
              <div className="te-button">
                <div className="te-lid" />
                <div className="te-pupil" suppressHydrationWarning />
              </div>
            </div>
            <p className="neu-loader-label">Loading your workspace…</p>
          </div>
        </div>
        {/* Boot-loader eye tracking: runs during HTML parse (pre-hydration) so
            the pupils follow the cursor from first paint. Self-terminates once
            BootLoader hides #sh-boot-loader. Mirrors TrackingEyes.jsx logic. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){
              var loader=document.getElementById('sh-boot-loader');
              if(!loader)return;
              if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
              var wrap=loader.querySelector('.te-wrap');
              var pupils=loader.querySelectorAll('.te-pupil');
              if(!wrap||!pupils.length)return;
              // Do NOT mutate classes/attributes here — React hydration compares
              // them and warns. Kill the wander keyframes via an injected
              // !important rule instead; inline transform writes are safe.
              var st=document.createElement('style');
              st.textContent='#sh-boot-loader .te-pupil{animation:none!important}';
              document.head.appendChild(st);
              var sockets=[],rects=[],pos=[];
              for(var i=0;i<pupils.length;i++){
                sockets.push(pupils[i].parentElement);
                rects.push({cx:0,cy:0,maxR:0});
                pos.push({x:0,y:0});
              }
              var target={x:0,y:0,active:false};
              function measure(){
                for(var i=0;i<sockets.length;i++){
                  var r=sockets[i].getBoundingClientRect();
                  rects[i].cx=r.left+r.width/2;
                  rects[i].cy=r.top+r.height/2;
                  rects[i].maxR=Math.min(r.width,r.height)*0.22;
                }
              }
              measure();
              function onMove(e){target.x=e.clientX;target.y=e.clientY;target.active=true;}
              function onLeave(){target.active=false;}
              window.addEventListener('pointermove',onMove,{passive:true});
              document.documentElement.addEventListener('pointerleave',onLeave);
              window.addEventListener('blur',onLeave);
              window.addEventListener('resize',measure,{passive:true});
              function tick(){
                if(loader.style.display==='none'){
                  window.removeEventListener('pointermove',onMove);
                  document.documentElement.removeEventListener('pointerleave',onLeave);
                  window.removeEventListener('blur',onLeave);
                  window.removeEventListener('resize',measure);
                  return;
                }
                for(var i=0;i<pupils.length;i++){
                  var rc=rects[i],tx=0,ty=0;
                  if(target.active){
                    var dx=target.x-rc.cx,dy=target.y-rc.cy,dist=Math.hypot(dx,dy);
                    if(dist>1){
                      var rad=Math.min(dist*0.18,rc.maxR),ang=Math.atan2(dy,dx);
                      tx=Math.cos(ang)*rad;ty=Math.sin(ang)*rad;
                    }
                  }
                  pos[i].x+=(tx-pos[i].x)*0.14;
                  pos[i].y+=(ty-pos[i].y)*0.14;
                  pupils[i].style.transform='translate3d('+pos[i].x.toFixed(2)+'px,'+pos[i].y.toFixed(2)+'px,0)';
                }
                requestAnimationFrame(tick);
              }
              requestAnimationFrame(tick);
            })();`,
          }}
        />
        <BootLoader />
        <AntdRegistry>
          <ConfigProvider
            theme={{
              token: {
                colorPrimary: '#7B68EE',
                colorBgLayout: '#E8E8E8',
                colorBgContainer: '#E8E8E8',
                colorTextHeading: '#27272A',
                colorText: '#3F3F46',
                fontSize: 16,
                fontSizeLG: 18,
                fontSizeSM: 14,
                fontSizeHeading1: 34,
                fontSizeHeading2: 28,
                fontSizeHeading3: 22,
                fontSizeHeading4: 18,
                controlHeight: 42,
                controlHeightLG: 48,
                controlHeightSM: 34,
                borderRadius: 14,
                borderRadiusLG: 24,
              },
            }}
          >
            <AntdApp notification={{ top: 76, maxCount: 3 }}>
              <NotificationBridge />
              <GlobalErrorListeners />
              <AuthProvider>
                <StatusProvider>
                  <NetworkStatusBar />
                  <Suspense fallback={null}>
                    <NavProgress />
                  </Suspense>
                  {children}
                </StatusProvider>
              </AuthProvider>
            </AntdApp>
          </ConfigProvider>
        </AntdRegistry>
      </body>
    </html>
  );
}
