'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import { ElevaxLogo } from '@/components/brand/ElevaxLogo'
import { unlockIncomingMessageSound } from '@/components/inbox/hooks/useNotificationSound'
import {
  SUPPORT_ACCOUNT_ACCESS_OPTIONS,
  getStoredSupportAccountId,
  getSupportAccountAccessLabel,
  persistSupportAccountPreference,
} from '@/lib/support-accounts'
import { createClient } from '@/lib/supabase/client'
import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'

type LoginVisualVariant = 'elevax' | 'adscale' | 'tiktok'

const STYLES = `
:root{
  --login-elevax-primary:#00D4AA;
  --login-elevax-primary-rgb:0,212,170;
  --login-tiktok-primary:#00F2EA;
  --login-tiktok-primary-rgb:0,242,234;
  --login-tiktok-secondary:#FF0050;
  --login-tiktok-secondary-rgb:255,0,80;
  --login-adscale-primary:#F3FFA7;
  --login-adscale-primary-rgb:243,255,167;
}

html,body{
  width:100%;height:100dvh!important;max-height:100dvh!important;overflow:hidden!important;overscroll-behavior:none!important;
}

.login-internalized-shell *{box-sizing:border-box;margin:0;padding:0}
.login-internalized-shell input::placeholder{color:rgba(186,194,201,.54)!important}
.login-internalized-shell button,.login-internalized-shell input{font:inherit}

@keyframes loginFadeInUp{from{opacity:0;transform:translateY(28px)}to{opacity:1;transform:translateY(0)}}
@keyframes loginFadeInRight{from{opacity:0;transform:translateX(30px)}to{opacity:1;transform:translateX(0)}}
@keyframes loginDrawArc{from{stroke-dasharray:0 2000;opacity:0}to{stroke-dasharray:2000 0;opacity:1}}
@keyframes loginBreatheLine{0%,100%{opacity:.3}50%{opacity:.7}}

.login-internalized-shell{
  position:fixed;inset:0;width:100vw;height:100dvh;min-height:100dvh;overflow:hidden;background:var(--void);overscroll-behavior:none;
  --primary-color:var(--login-elevax-primary);
  --primary-rgb:var(--login-elevax-primary-rgb);
  --primary-contrast:#04110F;
  --secondary-color:var(--login-elevax-primary);
  --secondary-rgb:var(--login-elevax-primary-rgb);
  --login-panel-bg:rgba(11,14,17,.92);
  --login-panel-border:rgba(var(--primary-rgb),.30);
  --login-line-color:rgba(var(--primary-rgb),.18);
  --login-input-bg:#11161A;
  --login-input-focus:#0B0E11;
  --login-subtle-fill:rgba(var(--primary-rgb),.05);
  --login-hover-fill:rgba(var(--primary-rgb),.08);
}

.login-theme--tiktok{
  --primary-color:var(--login-tiktok-primary);
  --primary-rgb:var(--login-tiktok-primary-rgb);
  --primary-contrast:#030707;
  --secondary-color:var(--login-tiktok-secondary);
  --secondary-rgb:var(--login-tiktok-secondary-rgb);
  --login-panel-border:rgba(var(--login-tiktok-primary-rgb),.32);
}

.login-theme--adscale{
  --primary-color:var(--login-adscale-primary);
  --primary-rgb:var(--login-adscale-primary-rgb);
  --primary-contrast:#000000;
  --secondary-color:#FFFFFF;
  --secondary-rgb:255,255,255;
  --login-panel-bg:rgba(0,0,0,.92);
  --login-panel-border:rgba(var(--login-adscale-primary-rgb),.40);
  --login-input-bg:#080A0C;
  --login-input-focus:#000000;
}

.login-internalized-canvas{
  position:fixed;inset:0;z-index:0;width:100%;height:100%;pointer-events:none;
}

.login-internalized-noise{
  position:fixed;inset:0;z-index:1;pointer-events:none;opacity:.052;mix-blend-mode:normal;
  background-image:
    radial-gradient(circle at center, rgba(var(--primary-rgb),.15) 0 1px, transparent 1.2px),
    linear-gradient(115deg, transparent 0 48%, rgba(255,255,255,.026) 50%, transparent 52%);
  background-size:18px 18px, 260px 260px;
}

.login-internalized-main{
  position:relative;z-index:2;display:flex;width:100%;height:100dvh;min-height:0;overflow:hidden;
}

.login-internalized-left,
.login-internalized-right{
  position:relative;z-index:2;display:flex;min-height:0;flex-direction:column;justify-content:center;
}

.login-internalized-left{
  flex:0 0 58%;align-items:center;justify-content:center;padding:72px 88px 72px 92px;
}

.login-internalized-right{
  flex:0 0 42%;align-items:flex-end;padding:clamp(24px,4vh,72px) 92px clamp(24px,4vh,72px) 44px;
}

.login-internalized-divider{
  width:1px;align-self:stretch;z-index:3;margin:72px 0;
  background:linear-gradient(180deg, transparent 0%, rgba(var(--primary-rgb),.05) 18%, rgba(var(--primary-rgb),.20) 50%, rgba(var(--primary-rgb),.05) 82%, transparent 100%);
  animation:loginBreatheLine 4s ease-in-out infinite;
}

.login-internalized-brand{
  position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;
  width:min(100%,560px);
}

.login-adscale-hero{
  position:relative;z-index:2;display:flex;align-items:center;justify-content:center;width:min(100%,760px);
  animation:loginFadeInUp .75s cubic-bezier(.16,1,.3,1) .12s both;
}

.login-adscale-brand{
  position:relative;z-index:1;display:flex;width:100%;flex-direction:column;align-items:center;justify-content:center;text-align:center;
}

.login-adscale-logo-row{
  position:relative;z-index:1;display:flex;align-items:flex-start;justify-content:center;gap:clamp(22px,2.8vw,44px);
  width:100%;
}

.login-adscale-elevax-stack{
  display:flex;flex:0 0 auto;flex-direction:column;align-items:center;justify-content:center;width:clamp(300px,24vw,390px);
}

.login-adscale-elevax.elevax-logo--wordmark{
  align-items:center!important;
}

.login-adscale-elevax.elevax-logo--wordmark .elevax-logo-copy{
  align-items:center!important;width:clamp(300px,24vw,390px)!important;
}

.login-adscale-elevax .elevax-logo-wordmark-image{
  width:clamp(300px,24vw,390px)!important;height:clamp(82px,6.6vw,104px)!important;
}

.login-adscale-x{
  display:flex;align-items:center;justify-content:center;height:clamp(82px,6.6vw,104px);
  color:rgba(var(--primary-rgb),.78);font-family:var(--f-display);font-size:clamp(30px,2.8vw,44px);font-weight:300;
  margin-top:0;line-height:1;text-shadow:none;
}

.login-adscale-mark{
  display:block;width:clamp(96px,7.6vw,136px);height:auto;margin-top:0;transform:none;filter:none;
}

.login-adscale-copy-block{
  display:flex;flex-direction:column;align-items:center;transform:translateX(clamp(44px,3.2vw,60px));
}

.login-adscale-byline{
  margin-top:10px!important;color:rgba(var(--primary-rgb),.84)!important;font-family:var(--f-mono)!important;
  font-size:12px!important;font-weight:700!important;letter-spacing:.32em!important;line-height:1!important;text-align:center!important;
  text-indent:.32em!important;text-transform:uppercase!important;
}

.login-adscale-accent{
  width:116px!important;height:1.5px!important;margin:22px auto 18px!important;
  background:linear-gradient(90deg, transparent, rgba(var(--primary-rgb),.48), transparent)!important;
}

.login-adscale-subtitle{
  color:rgba(138,130,150,.62)!important;font-family:var(--f-mono)!important;font-size:13px!important;
  font-weight:400!important;letter-spacing:0!important;text-transform:none!important;animation-delay:.28s;
}

.login-tiktok-hero{
  position:relative;z-index:2;display:flex;align-items:center;justify-content:center;width:min(100%,760px);
  animation:loginFadeInUp .75s cubic-bezier(.16,1,.3,1) .12s both;
}

.login-tiktok-brand{
  position:relative;z-index:1;display:flex;width:100%;flex-direction:column;align-items:center;justify-content:center;text-align:center;
}

.login-tiktok-logo-row{
  position:relative;z-index:1;display:flex;align-items:flex-start;justify-content:center;gap:clamp(22px,2.8vw,44px);
  width:100%;
}

.login-tiktok-elevax-stack{
  display:flex;flex:0 0 auto;flex-direction:column;align-items:center;justify-content:center;width:clamp(300px,24vw,390px);
}

.login-tiktok-elevax.elevax-logo--wordmark{
  align-items:center!important;
}

.login-tiktok-elevax.elevax-logo--wordmark .elevax-logo-copy{
  align-items:center!important;width:clamp(300px,24vw,390px)!important;
}

.login-tiktok-elevax .elevax-logo-wordmark-image{
  width:clamp(300px,24vw,390px)!important;height:clamp(82px,6.6vw,104px)!important;
}

.login-tiktok-x{
  display:flex;align-items:center;justify-content:center;height:clamp(82px,6.6vw,104px);
  color:rgba(var(--primary-rgb),.78);font-family:var(--f-display);font-size:clamp(30px,2.8vw,44px);font-weight:300;
  margin-top:0;line-height:1;text-shadow:none;
}

.login-tiktok-mark{
  display:block;width:auto;height:clamp(82px,6.6vw,104px);margin-top:0;transform:none;filter:none;
}

.login-tiktok-copy-block{
  display:flex;flex-direction:column;align-items:center;transform:translateX(clamp(44px,3.2vw,60px));
}

.login-tiktok-byline{
  margin-top:10px!important;color:rgba(var(--primary-rgb),.84)!important;font-family:var(--f-mono)!important;
  font-size:12px!important;font-weight:700!important;letter-spacing:.32em!important;line-height:1!important;text-align:center!important;
  text-indent:.32em!important;text-transform:uppercase!important;text-shadow:none;
}

.login-tiktok-accent{
  width:116px!important;height:1.5px!important;margin:22px auto 18px!important;border-radius:999px;
  background:linear-gradient(90deg, transparent, rgba(var(--primary-rgb),.52), rgba(var(--secondary-rgb),.32), transparent)!important;
  background-size:200% 100%;
}

.login-tiktok-subtitle{
  color:rgba(138,130,150,.62)!important;font-family:var(--f-mono)!important;font-size:13px!important;
  font-weight:400!important;letter-spacing:0!important;text-transform:none!important;animation-delay:.28s;
}

.login-internalized-logo-wrap{display:flex;justify-content:center;animation:loginFadeInUp .8s cubic-bezier(.16,1,.3,1) .12s both}

.login-internalized-brand-logo.elevax-logo--wordmark{
  align-items:center!important;
}

.login-internalized-brand-logo.elevax-logo--wordmark .elevax-logo-copy{
  align-items:center!important;width:420px!important;
}

.login-internalized-brand-logo .elevax-logo-wordmark-image{
  width:416px!important;height:102px!important;
}

.login-internalized-brand-logo.elevax-logo--wordmark .elevax-logo-byline{
  align-self:center!important;width:100%!important;margin-top:-11px!important;margin-left:0!important;
  padding-left:0!important;text-align:center!important;font-size:11px!important;letter-spacing:.34em!important;
}

.login-internalized-logo{
  color:var(--t1);font-family:var(--f-display);font-size:86px;font-weight:800;line-height:1;
  letter-spacing:.12em;text-transform:uppercase;
}

.login-internalized-logo-x{
  color:var(--primary-color);text-shadow:none;
}

.login-internalized-byline{
  margin-top:12px;font-family:var(--f-mono);font-size:12px;font-weight:500;color:rgba(var(--primary-rgb),.76);
  letter-spacing:.32em;text-transform:uppercase;animation:loginFadeInUp .8s cubic-bezier(.16,1,.3,1) .18s both;
}

.login-internalized-accent{
  width:116px;height:1.5px;border-radius:999px;margin:24px auto 20px;
  background:linear-gradient(90deg, transparent, rgba(var(--primary-rgb),.48), transparent);
  background-size:200% 100%;
}

.login-internalized-subtitle{
  font-family:var(--f-mono);font-size:13px;font-weight:400;color:rgba(138,130,150,.62);
  letter-spacing:.18em;text-transform:uppercase;animation:loginFadeInUp .8s cubic-bezier(.16,1,.3,1) .28s both;
}

.login-internalized-form-wrap{
  position:relative;max-width:430px;width:100%;max-height:calc(100dvh - 48px);overflow:hidden;
  padding:clamp(24px,3.5vh,34px) 34px clamp(58px,7vh,88px);
  border:1px solid var(--login-panel-border);border-radius:18px;
  background:linear-gradient(180deg, rgba(255,255,255,.035), rgba(255,255,255,.012)), var(--login-panel-bg);
  backdrop-filter:none;
  box-shadow:none;
  animation:loginFadeInRight .55s cubic-bezier(.16,1,.3,1) .08s both;
}

.login-internalized-form-wrap::before{
  content:"";position:absolute;inset:12px;border:1px solid rgba(var(--primary-rgb),.12);border-radius:14px;pointer-events:none;
}

.login-internalized-title{
  font-family:var(--font-roboto-slab), "Roboto Slab", "Anton", var(--f-display), serif;font-weight:800;font-size:40px;color:var(--t1);letter-spacing:.02em;text-transform:uppercase;
  margin-bottom:clamp(18px,3vh,28px);
  animation:loginFadeInRight .7s cubic-bezier(.16,1,.3,1) .3s both;
}

.login-internalized-copy{
  margin:10px 0 clamp(22px,3.2vh,34px);font-family:var(--f-mono);font-size:11px;color:rgba(196,204,210,.58);line-height:1.75;letter-spacing:.02em;
  animation:loginFadeInRight .7s cubic-bezier(.16,1,.3,1) .38s both;
}

.login-support-tabs{
  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;margin:-14px 0 22px;
  border-top:1px solid #2A2E35;border-bottom:1px solid #2A2E35;
  animation:loginFadeInRight .7s cubic-bezier(.16,1,.3,1) .42s both;
}

.login-support-tab{
  position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;min-height:44px;padding:0 12px;border:0;border-right:1px solid #2A2E35;
  border-bottom:2px solid transparent;
  border-radius:0;background:transparent;color:rgba(239,236,244,.55);cursor:pointer;text-align:center;
  transition:color 120ms linear, background-color 120ms linear;
}

.login-support-tab::before{
  content:none;
}

.login-support-tab:last-child{border-right:0}

.login-support-tab:hover:not(:disabled),
.login-support-tab:focus-visible{
  background:var(--login-hover-fill);color:rgba(255,255,255,.86);outline:1px solid rgba(var(--primary-rgb),.34);outline-offset:-1px;
}

.login-support-tab.is-active{
  background:var(--login-subtle-fill);color:var(--primary-color);border-bottom-color:var(--primary-color);box-shadow:none;
}

.login-support-tab.is-active::before{opacity:0}

.login-support-tab strong{
  position:relative;z-index:1;font-family:var(--f-mono);font-size:10px;font-weight:500;line-height:1.2;letter-spacing:.12em;text-transform:uppercase;
}

.login-support-tab span{
  display:none;
}

.login-support-tab.is-active span{color:rgba(232,255,165,.74)}

.login-support-active{
  margin:0 0 clamp(16px,3vh,24px);font-family:var(--f-mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;
  color:rgba(138,130,150,.58);animation:loginFadeInRight .7s cubic-bezier(.16,1,.3,1) .44s both;
}

.login-support-active strong{color:var(--primary-color);font-weight:700}

.login-internalized-shell--adscale{
  background:#000000!important;
}

.login-internalized-shell--adscale .login-internalized-main,
.login-internalized-shell--adscale .login-internalized-left,
.login-internalized-shell--adscale .login-internalized-right{
  background:transparent!important;
}

.login-internalized-shell--adscale .login-internalized-canvas{
  background:#000000!important;
}

.login-internalized-shell--adscale .login-internalized-noise{
  opacity:.075;
}

.login-internalized-shell--adscale .login-internalized-divider{
  background:linear-gradient(180deg, transparent 0%, rgba(var(--primary-rgb),.06) 18%, rgba(var(--primary-rgb),.24) 50%, rgba(var(--primary-rgb),.06) 82%, transparent 100%)!important;
}

.login-internalized-shell--adscale .login-adscale-x,
.login-internalized-shell--adscale .login-adscale-byline{
  color:var(--primary-color)!important;
}

.login-internalized-shell--adscale .login-adscale-accent{
  background:linear-gradient(90deg, transparent, rgba(var(--primary-rgb),.58), transparent)!important;
}

.login-internalized-shell--adscale .login-internalized-form-wrap{
  border-color:var(--login-panel-border)!important;
  background:linear-gradient(180deg, rgba(255,255,255,.05), rgba(var(--primary-rgb),.018)), var(--login-panel-bg)!important;
  box-shadow:none!important;
}

.login-internalized-shell--adscale .login-internalized-form-wrap::before{
  border-color:rgba(var(--primary-rgb),.18)!important;
}

.login-internalized-shell--adscale .login-internalized-title{
  color:#FFFFFF!important;
}

.login-internalized-shell--adscale .login-internalized-copy,
.login-internalized-shell--adscale .login-internalized-label,
.login-internalized-shell--adscale .login-internalized-remember,
.login-internalized-shell--adscale .login-internalized-footer-text,
.login-internalized-shell--adscale .login-internalized-footer-version{
  color:rgba(255,255,255,.62)!important;
}

.login-internalized-shell--adscale .login-internalized-label{
  color:rgba(255,255,255,.84)!important;
}

.login-internalized-shell--adscale .login-support-tab{
  border-color:#2A2E35;
  background:transparent;
  color:rgba(255,255,255,.76);
}

.login-internalized-shell--adscale .login-support-tab::before{
  content:none;
}

.login-internalized-shell--adscale .login-support-tab:hover:not(:disabled),
.login-internalized-shell--adscale .login-support-tab:focus-visible{
  background:var(--login-hover-fill);
  color:#FFFFFF;
  outline-color:rgba(var(--primary-rgb),.42);
}

.login-internalized-shell--adscale .login-support-tab.is-active{
  background:var(--login-subtle-fill);
  color:var(--primary-color);
  border-bottom-color:var(--primary-color);
  box-shadow:none;
}

.login-internalized-shell--adscale .login-support-tab.is-active span{
  color:rgba(var(--primary-rgb),.82);
}

.login-internalized-shell--adscale .login-support-active strong,
.login-internalized-shell--adscale .login-internalized-forgot,
.login-internalized-shell--adscale .login-internalized-eye:hover{
  color:var(--primary-color)!important;
}

.login-internalized-shell--adscale .login-internalized-input{
  border-color:#2A2E35!important;
  background:#080A0C!important;
  color:#FFFFFF!important;
}

.login-internalized-shell--adscale .login-internalized-input.is-focused{
  border-color:var(--primary-color)!important;
  background-image:linear-gradient(90deg, var(--primary-color) 0 2px, transparent 2px)!important;
  background-color:var(--login-input-focus)!important;
  box-shadow:none!important;
}

.login-internalized-shell--adscale .login-internalized-box{
  border-color:#2A2E35!important;
  background:#080A0C!important;
}

.login-internalized-shell--adscale .login-internalized-submit{
  border-color:var(--primary-color)!important;
  background:var(--primary-color)!important;
  color:var(--primary-contrast)!important;
  box-shadow:none!important;
}

.login-internalized-shell--adscale .login-internalized-submit:hover:not(:disabled){
  background:var(--primary-color)!important;
  color:var(--primary-contrast)!important;
  box-shadow:none!important;
}

.login-internalized-shell--tiktok .login-internalized-divider{
  background:linear-gradient(180deg, transparent 0%, rgba(var(--primary-rgb),.05) 18%, rgba(var(--secondary-rgb),.17) 50%, rgba(var(--primary-rgb),.05) 82%, transparent 100%)!important;
}

.login-internalized-shell--tiktok .login-internalized-form-wrap{
  border-color:var(--login-panel-border)!important;
  background:
    radial-gradient(circle at 86% 14%, rgba(var(--secondary-rgb),.07), transparent 34%),
    radial-gradient(circle at 18% 100%, rgba(var(--primary-rgb),.08), transparent 34%),
    linear-gradient(180deg, rgba(255,255,255,.04), rgba(var(--primary-rgb),.018)),
    rgba(11,14,17,.90)!important;
  box-shadow:none!important;
}

.login-internalized-shell--tiktok .login-internalized-form-wrap::before{
  border-color:rgba(var(--primary-rgb),.14)!important;
}

.login-internalized-shell--tiktok .login-support-tab:hover:not(:disabled),
.login-internalized-shell--tiktok .login-support-tab:focus-visible{
  background:var(--login-hover-fill);
  color:#FFFFFF;
  outline-color:rgba(var(--primary-rgb),.36);
}

.login-internalized-shell--tiktok .login-support-tab.is-active{
  background:var(--login-subtle-fill);
  color:var(--primary-color);
  border-bottom-color:var(--primary-color);
  box-shadow:none;
}

.login-internalized-shell--tiktok .login-support-tab::before{
  content:none;
}

.login-internalized-shell--tiktok .login-support-tab.is-active span{
  color:rgba(var(--primary-rgb),.74);
}

.login-internalized-shell--tiktok .login-support-active strong,
.login-internalized-shell--tiktok .login-internalized-forgot,
.login-internalized-shell--tiktok .login-internalized-eye:hover{
  color:var(--primary-color)!important;
}

.login-internalized-shell--tiktok .login-internalized-input.is-focused{
  border-color:var(--primary-color)!important;
  background-image:linear-gradient(90deg, var(--primary-color) 0 2px, transparent 2px)!important;
  background-color:var(--login-input-focus)!important;
  box-shadow:none!important;
}

.login-internalized-shell--tiktok .login-internalized-submit{
  border-color:var(--primary-color)!important;
  background:var(--primary-color)!important;
  color:var(--primary-contrast)!important;
  box-shadow:none!important;
}

.login-internalized-shell--tiktok .login-internalized-submit:hover:not(:disabled){
  background:var(--primary-color)!important;
  color:var(--primary-contrast)!important;
  box-shadow:none!important;
}

.login-internalized-form{
  display:flex;flex-direction:column;
}

.login-internalized-field{
  margin-bottom:clamp(16px,2.8vh,24px);animation:loginFadeInRight .7s cubic-bezier(.16,1,.3,1) both;
}

.login-internalized-field:nth-of-type(1){animation-delay:.46s}
.login-internalized-field:nth-of-type(2){animation-delay:.54s}

.login-internalized-label{
  display:block;margin-bottom:8px;font-family:var(--f-mono);font-size:10px;font-weight:700;color:rgba(238,243,245,.82);
  letter-spacing:.16em;text-transform:uppercase;
}

.login-internalized-input-wrap{
  position:relative;
}

.login-internalized-eye{
  position:absolute;right:0;top:0;bottom:0;display:flex;align-items:center;justify-content:center;min-width:48px;border:none;background:none;padding:0 15px;cursor:pointer;
  color:rgba(186,194,201,.64);font-size:14px;line-height:1;transition:color 120ms linear, opacity 120ms linear;
}

.login-internalized-eye:hover{
  color:var(--primary-color);opacity:.92;
}

.login-internalized-input{
  width:100%;padding:14px 18px;background:var(--login-input-bg);border:1px solid #2A2E35;border-radius:8px;
  color:var(--t1);font-family:var(--f-mono);font-size:12px;letter-spacing:.02em;outline:none;transition:border-color 120ms linear, background-color 120ms linear, color 120ms linear;
}

.login-internalized-input-wrap .login-internalized-input{
  padding-right:58px;
}

.login-internalized-input.is-focused{
  background-color:var(--login-input-focus);background-image:linear-gradient(90deg, var(--primary-color) 0 2px, transparent 2px);border-color:var(--primary-color);
  box-shadow:none;
}

.login-internalized-meta{
  display:flex;justify-content:space-between;align-items:center;margin-bottom:clamp(20px,3.5vh,32px);
  animation:loginFadeInRight .7s cubic-bezier(.16,1,.3,1) .6s both;
}

.login-internalized-remember{
  display:flex;align-items:center;gap:8px;font-family:var(--f-mono);font-size:11px;color:rgba(196,204,210,.58);
}

.login-internalized-box{
  width:16px;height:16px;border-radius:5px;border:1px solid #2A2E35;background:#11161A;
}

.login-internalized-forgot{
  font-family:var(--f-mono);font-size:11px;font-weight:600;color:rgba(var(--primary-rgb),.78);
}

.login-internalized-submit{
  position:relative;overflow:hidden;width:100%;padding:16px 0;border:1px solid var(--primary-color);border-radius:10px;cursor:pointer;
  background:var(--primary-color);color:var(--primary-contrast);
  font-family:var(--f-mono);font-size:12px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;
  transition:opacity 120ms linear, filter 120ms linear, border-color 120ms linear;
  box-shadow:none;
  animation:loginFadeInRight .7s cubic-bezier(.16,1,.3,1) .68s both;
}

.login-internalized-submit:hover:not(:disabled){
  opacity:.92;filter:brightness(1.04);transform:none;
  box-shadow:none;
}

.login-internalized-submit:disabled{
  cursor:not-allowed;opacity:.65;
}

.login-internalized-submit::before{
  content:none;
}

.login-internalized-submit span{
  position:relative;z-index:1;
}

.login-internalized-error{
  margin-top:14px;font-family:var(--f-mono);font-size:12px;line-height:1.6;color:#ff9a9a;
}

.login-internalized-footer{
  position:absolute;left:34px;right:34px;bottom:24px;display:flex;justify-content:space-between;align-items:center;
}

.login-internalized-footer-text{
  font-family:var(--f-mono);font-size:10px;color:rgba(138,130,150,.46);letter-spacing:.12em;text-transform:uppercase;
}

.login-internalized-footer-version{
  font-family:var(--f-mono);font-size:10px;color:rgba(138,130,150,.34);
}

@media (max-width: 960px){
  .login-internalized-main{flex-direction:column}
  .login-internalized-left{flex:0 0 auto;min-height:42vh;padding:48px 24px 28px}
  .login-internalized-divider{display:none}
  .login-internalized-right{flex:1 1 auto;align-items:stretch;padding:24px 24px 84px}
  .login-internalized-form-wrap{max-width:none}
  .login-internalized-footer{left:24px;right:24px;bottom:18px}
  .login-internalized-logo{font-size:64px}
  .login-internalized-brand-logo.elevax-logo--wordmark .elevax-logo-copy{width:320px!important}
  .login-internalized-brand-logo .elevax-logo-wordmark-image{width:316px!important;height:78px!important}
  .login-internalized-brand-logo.elevax-logo--wordmark .elevax-logo-byline{margin-left:0!important;font-size:9px!important}
  .login-internalized-byline{font-size:11px}
  .login-internalized-subtitle{font-size:11px}
  .login-support-tabs{grid-template-columns:1fr}
  .login-support-tab{min-height:54px;padding:10px 12px}
}
`

function CanvasBg({ variant = 'elevax' }: { variant?: LoginVisualVariant }) {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    let resizeFrame = 0
    let drawBackground: ((now?: number) => void) | null = null

    const resize = () => {
      width = canvas.width = window.innerWidth
      height = canvas.height = window.innerHeight
      if (drawBackground) {
        cancelAnimationFrame(resizeFrame)
        resizeFrame = requestAnimationFrame(() => drawBackground?.())
      }
    }

    resize()
    window.addEventListener('resize', resize)

    const isAdscale = variant === 'adscale'
    const isTikTok = variant === 'tiktok'

    const blobs = isAdscale
      ? [
          { r: 520, g: '0,0,0', a: 1, speed: 0.26, orbit: 120, ax: 0.22, ay: 0.22 },
          { r: 460, g: '8,8,8', a: 0.9, speed: 0.22, orbit: 120, ax: 0.82, ay: 0.18 },
          { r: 430, g: '13,13,12', a: 0.82, speed: 0.24, orbit: 130, ax: 0.44, ay: 0.78 },
          { r: 300, g: '243,255,167', a: 0.075, speed: 0.18, orbit: 86, ax: 0.28, ay: 0.4 },
          { r: 260, g: '255,255,255', a: 0.045, speed: 0.16, orbit: 70, ax: 0.7, ay: 0.52 },
        ]
      : isTikTok
        ? [
            { r: 560, g: '0,18,22', a: 0.98, speed: 0.28, orbit: 118, ax: 0.2, ay: 0.18 },
            { r: 460, g: '0,242,234', a: 0.12, speed: 0.21, orbit: 110, ax: 0.77, ay: 0.22 },
            { r: 380, g: '255,0,80', a: 0.09, speed: 0.24, orbit: 118, ax: 0.36, ay: 0.78 },
            { r: 400, g: '7,56,61', a: 0.42, speed: 0.2, orbit: 92, ax: 0.58, ay: 0.48 },
            { r: 230, g: '212,255,71', a: 0.045, speed: 0.18, orbit: 70, ax: 0.3, ay: 0.42 },
          ]
        : [
            { r: 420, g: '9,8,10', a: 0.95, speed: 0.32, orbit: 120, ax: 0.2, ay: 0.2 },
            { r: 340, g: '14,12,15', a: 0.96, speed: 0.24, orbit: 105, ax: 0.8, ay: 0.18 },
            { r: 360, g: '20,18,23', a: 0.9, speed: 0.28, orbit: 130, ax: 0.45, ay: 0.78 },
            { r: 300, g: '34,32,40', a: 0.26, speed: 0.2, orbit: 90, ax: 0.15, ay: 0.7 },
            { r: 340, g: '27,24,31', a: 0.92, speed: 0.26, orbit: 115, ax: 0.7, ay: 0.5 },
            { r: 200, g: '0,212,170', a: 0.08, speed: 0.18, orbit: 70, ax: 0.3, ay: 0.4 },
          ]

    const phases = blobs.map(() => [Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28])
    const startTime = performance.now()

    const particles = Array.from({ length: 28 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.2 + 0.3,
      speed: Math.random() * 0.00008 + 0.00004,
      drift: (Math.random() - 0.5) * 0.00006,
      opacity: Math.random() * 0.22 + 0.04,
      phase: Math.random() * Math.PI * 2,
    }))

    const draw = (now: number = startTime + 900) => {
      const time = (now - startTime) / 1000
      ctx.clearRect(0, 0, width, height)

      const gradient = ctx.createLinearGradient(0, 0, 0, height)
      if (isAdscale) {
        gradient.addColorStop(0, '#000000')
        gradient.addColorStop(0.3, '#030303')
        gradient.addColorStop(0.62, '#080808')
        gradient.addColorStop(1, '#000000')
      } else if (isTikTok) {
        gradient.addColorStop(0, '#03181b')
        gradient.addColorStop(0.28, '#042529')
        gradient.addColorStop(0.58, '#03191d')
        gradient.addColorStop(1, '#07080c')
      } else {
        gradient.addColorStop(0, '#09080a')
        gradient.addColorStop(0.25, '#0e0c0f')
        gradient.addColorStop(0.5, '#141217')
        gradient.addColorStop(0.75, '#1b181f')
        gradient.addColorStop(1, '#222028')
      }
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, width, height)

      blobs.forEach((blob, index) => {
        const cx = blob.ax * width + Math.sin(time * blob.speed + phases[index][0]) * blob.orbit
        const cy = blob.ay * height + Math.cos(time * blob.speed * 0.7 + phases[index][1]) * blob.orbit * 0.8
        const scale = 1 + Math.sin(time * blob.speed * 0.5 + phases[index][2]) * 0.18
        const radius = blob.r * scale
        const radial = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
        radial.addColorStop(0, `rgba(${blob.g},${blob.a})`)
        radial.addColorStop(0.6, `rgba(${blob.g},${blob.a * 0.35})`)
        radial.addColorStop(1, `rgba(${blob.g},0)`)
        ctx.fillStyle = radial
        ctx.beginPath()
        ctx.arc(cx, cy, radius, 0, Math.PI * 2)
        ctx.fill()
      })

      particles.forEach((particle) => {
        particle.y -= particle.speed
        particle.x += Math.sin(time * 0.5 + particle.phase) * particle.drift
        if (particle.y < -0.01) {
          particle.y = 1.01
          particle.x = Math.random()
        }
        const px = particle.x * width
        const py = particle.y * height
        const pulse = 0.5 + 0.5 * Math.sin(time * 1.2 + particle.phase)
        ctx.globalAlpha = particle.opacity * (0.6 + 0.4 * pulse)
        ctx.fillStyle = isAdscale
          ? 'rgba(243,255,167,1)'
          : isTikTok
            ? (particle.phase % 2 > 1 ? 'rgba(255,0,80,1)' : 'rgba(0,242,234,1)')
            : 'rgba(0,212,170,1)'
        ctx.beginPath()
        ctx.arc(px, py, particle.r, 0, Math.PI * 2)
        ctx.fill()
      })

      ctx.globalAlpha = 1
    }

    drawBackground = draw
    draw()

    return () => {
      cancelAnimationFrame(resizeFrame)
      window.removeEventListener('resize', resize)
    }
  }, [variant])

  return <canvas ref={ref} className="login-internalized-canvas" aria-hidden="true" />
}

function addSupportAccountToRedirect(redirectPath: string, supportAccountId: string): string {
  try {
    const url = new URL(redirectPath, 'https://elevax.local')
    url.searchParams.set('supportAccountId', supportAccountId)
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return `/inbox?supportAccountId=${encodeURIComponent(supportAccountId)}`
  }
}

function Arcs({ variant = 'elevax' }: { variant?: LoginVisualVariant }) {
  const isAdscale = variant === 'adscale'
  const isTikTok = variant === 'tiktok'
  const primary = isAdscale
    ? 'rgba(243,255,167,0.44)'
    : isTikTok
      ? 'rgba(0,242,234,0.38)'
      : 'rgba(0,212,170,0.44)'
  const secondary = isAdscale
    ? 'rgba(243,255,167,0.27)'
    : isTikTok
      ? 'rgba(255,0,80,0.24)'
      : 'rgba(0,212,170,0.26)'
  const soft = isAdscale
    ? 'rgba(243,255,167,0.18)'
    : isTikTok
      ? 'rgba(0,242,234,0.18)'
      : 'rgba(0,212,170,0.22)'
  const faint = isAdscale
    ? 'rgba(243,255,167,0.12)'
    : isTikTok
      ? 'rgba(255,0,80,0.12)'
      : 'rgba(0,212,170,0.13)'
  const white = isAdscale ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.14)'
  const whiteFaint = isAdscale ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.08)'

  return (
    <svg
      viewBox="0 0 1400 900"
      fill="none"
      style={{
        position: 'fixed',
        inset: '-8% -6%',
        width: '112vw',
        height: '116vh',
        opacity: 0.2,
        pointerEvents: 'none',
      }}
      aria-hidden="true"
    >
      <g>
        <path
          d="M -260 940 C 90 660, 350 430, 760 220 S 1270 -40, 1570 -210"
          stroke={primary}
          strokeWidth="1.7"
          style={{ animation: 'loginDrawArc 2.8s ease-out both' }}
        />
        <path
          d="M -210 1010 A 980 980 0 0 1 770 30"
          stroke={secondary}
          strokeWidth="1.15"
          style={{ animation: 'loginDrawArc 3s ease-out 0.1s both' }}
        />
      </g>
      <path
        d="M -180 880 C 180 620, 490 380, 920 120 S 1300 -60, 1520 -170"
        stroke={soft}
        strokeWidth="1.1"
        style={{ animation: 'loginDrawArc 3.2s ease-out both' }}
      />
      <path
        d="M -80 940 A 880 880 0 0 1 800 60"
        stroke={white}
        strokeWidth="0.9"
        style={{ animation: 'loginDrawArc 3.6s ease-out 0.3s both' }}
      />
      <path
        d="M 120 940 C 420 640, 640 410, 1020 120 S 1320 -80, 1480 -180"
        stroke={faint}
        strokeWidth="0.75"
        style={{ animation: 'loginDrawArc 4s ease-out 0.6s both' }}
      />
      <path
        d="M 1510 10 A 780 780 0 0 1 600 520"
        stroke={whiteFaint}
        strokeWidth="0.7"
        style={{ animation: 'loginDrawArc 4.4s ease-out 1s both' }}
      />
    </svg>
  )
}

function AdscaleHero() {
  return (
    <div className="login-adscale-hero">
      <div className="login-adscale-brand">
        <div className="login-adscale-logo-row" aria-label="Elevax em parceria com Adscale">
          <div className="login-adscale-elevax-stack">
            <ElevaxLogo variant="wordmark" className="login-adscale-elevax" />
            <div className="login-adscale-copy-block">
              <div className="login-internalized-byline login-adscale-byline">BY AVANT IA</div>
              <div className="login-internalized-accent login-adscale-accent" />
            </div>
          </div>

          <span className="login-adscale-x" aria-hidden="true">&times;</span>
          <Image
            src="/brand/adscale-mark.png"
            alt=""
            width={326}
            height={252}
            className="login-adscale-mark"
            draggable={false}
          />
        </div>
      </div>
    </div>
  )
}

function TikTokHero() {
  return (
    <div className="login-tiktok-hero">
      <div className="login-tiktok-brand">
        <div className="login-tiktok-logo-row" aria-label="Elevax em parceria com TikTok">
          <div className="login-tiktok-elevax-stack">
            <ElevaxLogo variant="wordmark" className="login-tiktok-elevax" />
            <div className="login-tiktok-copy-block">
              <div className="login-internalized-byline login-tiktok-byline">BY AVANT IA</div>
              <div className="login-internalized-accent login-tiktok-accent" />
            </div>
          </div>

          <span className="login-tiktok-x" aria-hidden="true">&times;</span>
          <Image
            src="/brand/tiktok-mark.png"
            alt=""
            width={415}
            height={170}
            className="login-tiktok-mark"
            priority
            draggable={false}
          />
        </div>
      </div>
    </div>
  )
}

function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const redirect = searchParams.get('redirect') || '/inbox'
  const safeRedirect = redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/inbox'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [focused, setFocused] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [selectedSupportAccountId, setSelectedSupportAccountId] = useState(() =>
    getStoredSupportAccountId()
  )

  useEffect(() => {
    setSelectedSupportAccountId(getStoredSupportAccountId())
  }, [])

  function handleSupportAccountSelect(supportAccountId: string) {
    setSelectedSupportAccountId(persistSupportAccountPreference(supportAccountId))
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    unlockIncomingMessageSound()
    setError(null)
    setLoading(true)

    try {
      const supabase = createClient()
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (authError) {
        if (
          authError.message.toLowerCase().includes('invalid') ||
          authError.message.toLowerCase().includes('credentials') ||
          authError.message.toLowerCase().includes('password')
        ) {
          setError('Email ou senha incorretos. Tente novamente.')
        } else if (
          authError.message.toLowerCase().includes('network') ||
          authError.message.toLowerCase().includes('fetch')
        ) {
          setError('Erro ao conectar. Tente novamente em instantes.')
        } else {
          setError('Email ou senha incorretos. Tente novamente.')
        }
      } else {
        if (!data.session) {
          setError('Login aceito, mas a sessão não foi salva no navegador. Tente novamente em uma aba normal.')
          return
        }

        persistSupportAccountPreference(selectedSupportAccountId)
        router.replace(addSupportAccountToRedirect(safeRedirect, selectedSupportAccountId))
        router.refresh()
      }
    } catch {
      setError('Erro ao conectar. Tente novamente em instantes.')
    } finally {
      setLoading(false)
    }
  }

  const inputClassName = (field: string) =>
    `login-internalized-input${focused === field ? ' is-focused' : ''}`
  const _selectedSupportLabel = getSupportAccountAccessLabel(selectedSupportAccountId)
  const isAdscaleLogin = selectedSupportAccountId === ADSCALE_SUPPORT_ACCOUNT_ID
  const isTikTokLogin = selectedSupportAccountId === TIKTOK_SUPPORT_ACCOUNT_ID
  const visualVariant: LoginVisualVariant = isAdscaleLogin ? 'adscale' : isTikTokLogin ? 'tiktok' : 'elevax'
  const shellClassName = [
    'login-internalized-shell',
    `login-theme--${visualVariant}`,
    isAdscaleLogin ? 'login-internalized-shell--adscale' : '',
    isTikTokLogin ? 'login-internalized-shell--tiktok' : '',
  ].filter(Boolean).join(' ')

  return (
    <div className={shellClassName}>
      <style>{STYLES}</style>
      <CanvasBg variant={visualVariant} />
      <div className="login-internalized-noise" />

      <div className="login-internalized-main">
        <div className="login-internalized-left">
          {isAdscaleLogin ? (
            <>
              <Arcs variant="adscale" />
              <AdscaleHero />
            </>
          ) : isTikTokLogin ? (
            <>
              <Arcs variant="tiktok" />
              <TikTokHero />
            </>
          ) : (
            <>
              <Arcs />

              <div className="login-internalized-brand">
                <div className="login-internalized-logo-wrap">
                  <ElevaxLogo variant="wordmark" showByline className="login-internalized-brand-logo" />
                </div>

                <div className="login-internalized-accent" />

              </div>
            </>
          )}
        </div>

        <div className="login-internalized-divider" />

        <div className="login-internalized-right">
          <div className="login-internalized-form-wrap">
            <h2 className="login-internalized-title">Entrar</h2>
            <div className="login-support-tabs" role="tablist" aria-label="Selecionar suporte">
              {SUPPORT_ACCOUNT_ACCESS_OPTIONS.map((account) => {
                const isActive = account.id === selectedSupportAccountId

                return (
                  <button
                    key={account.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`login-support-tab ${isActive ? 'is-active' : ''}`}
                    onPointerDown={(event) => {
                      if (event.pointerType === 'mouse' && event.button !== 0) return
                      handleSupportAccountSelect(account.id)
                    }}
                    onClick={() => handleSupportAccountSelect(account.id)}
                    disabled={loading}
                  >
                    <strong>{account.accessLabel}</strong>
                  </button>
                )
              })}
            </div>

            <form onSubmit={handleLogin} className="login-internalized-form">
              <div className="login-internalized-field">
                <label htmlFor="email" className="login-internalized-label">
                  E-mail
                </label>
                <input
                  id="email"
                  type="email"
                  placeholder="seu@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onFocus={() => setFocused('email')}
                  onBlur={() => setFocused(null)}
                  disabled={loading}
                  required
                  className={inputClassName('email')}
                />
              </div>

              <div className="login-internalized-field">
                <label htmlFor="password" className="login-internalized-label">
                  Senha
                </label>
                <div className="login-internalized-input-wrap">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="digite sua senha"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onFocus={() => setFocused('password')}
                    onBlur={() => setFocused(null)}
                    disabled={loading}
                    required
                    className={inputClassName('password')}
                  />
                  <button
                    type="button"
                    className="login-internalized-eye"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showPassword ? '○' : '◉'}
                  </button>
                </div>
              </div>

              <div className="login-internalized-meta" aria-hidden="true">
                <label className="login-internalized-remember">
                  <div className="login-internalized-box" />
                  Lembrar de mim
                </label>
                <span className="login-internalized-forgot">Recuperar senha</span>
              </div>

              <button type="submit" className="login-internalized-submit" disabled={loading}>
                <span>{loading ? 'Entrando...' : 'Entrar'}</span>
              </button>

              {error && (
                <p role="alert" className="login-internalized-error">
                  {error}
                </p>
              )}
            </form>

          </div>
        </div>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  )
}
