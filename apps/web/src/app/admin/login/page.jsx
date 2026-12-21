'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { CrownOutlined } from '@ant-design/icons';
import { useAuth } from '../../../context/AuthContext';
import AuthLoginCard from '../../../components/AuthLoginCard';

export default function AdminLoginPage() {
  const router = useRouter();
  const { user, authReady, login } = useAuth();

  // Only redirect when already authenticated as super_admin.
  // Never revoke or announce a separate client workspace session.
  useEffect(() => {
    if (!authReady || !user) return;
    if (user.role === 'super_admin') {
      router.replace('/dashboard');
    }
  }, [authReady, user, router]);

  const handleLogin = async (values, replaceOldest = false) => {
    const signedUser = await login({
      email: values.platform_email?.trim(),
      password: values.platform_password,
      replaceOldest,
      portal: 'admin',
    });
    if (signedUser) {
      router.replace('/dashboard');
    }
  };

  return (
    <AuthLoginCard
      icon={<CrownOutlined />}
      title="Super Admin Portal"
      subtitle="Restricted strictly to Platform Super Admin accounts"
      emailName="platform_email"
      passwordName="platform_password"
      emailLabel="Admin Email Address"
      emailRequiredMessage="Please enter your admin email address"
      emailPlaceholder="admin@company.com"
      emailAutoComplete="username"
      submitLabel="Sign In to Admin Portal"
      sideLink={{ href: '/login', label: 'Client Staff Login →' }}
      onLogin={handleLogin}
    />
  );
}
