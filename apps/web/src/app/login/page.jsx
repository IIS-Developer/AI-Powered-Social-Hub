'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SafetyCertificateOutlined } from '@ant-design/icons';
import { useAuth } from '../../context/AuthContext';
import { getDefaultLandingRoute } from '../../lib/permissions';
import AuthLoginCard from '../../components/AuthLoginCard';

export default function LoginPage() {
  const router = useRouter();
  const { user, authReady, login } = useAuth();
  const [shopSlugParam, setShopSlugParam] = useState(undefined);

  useEffect(() => {
    let active = true;
    if (typeof window !== 'undefined') {
      const shopParam = new URLSearchParams(window.location.search).get('shop');
      if (shopParam) {
        const normalized = shopParam.trim().toLowerCase();
        queueMicrotask(() => {
          if (active) setShopSlugParam(normalized);
        });
      }
    }
    return () => {
      active = false;
    };
  }, []);

  // Only redirect if already signed into a client workspace session.
  // Never revoke or announce a separate Super Admin session on /login.
  useEffect(() => {
    if (!authReady || !user) return;
    if (user.role !== 'super_admin') {
      router.replace(getDefaultLandingRoute(user));
    }
  }, [authReady, user, router]);

  const handleLogin = async (values, replaceOldest = false) => {
    const loggedIn = await login({
      email: values.workspace_email?.trim(),
      password: values.workspace_password,
      clientCode: shopSlugParam || undefined,
      replaceOldest,
      portal: 'client',
    });
    router.replace(getDefaultLandingRoute(loggedIn));
  };

  return (
    <AuthLoginCard
      icon={<SafetyCertificateOutlined />}
      title="Sign in to your workspace"
      subtitle="Enter your email and password to continue"
      emailName="workspace_email"
      passwordName="workspace_password"
      emailPlaceholder="name@company.com"
      emailAutoComplete="off"
      passwordAutoComplete="new-password"
      showForgotPassword
      forgotClientCode={shopSlugParam || null}
      submitLabel="Sign In"
      onLogin={handleLogin}
    />
  );
}
