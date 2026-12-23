import React from 'react';
import AppShell from '../../components/AppShell';

export default function AuthenticatedAppLayout({ children }) {
  return <AppShell>{children}</AppShell>;
}
