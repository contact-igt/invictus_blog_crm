'use client';
import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/components/ui/input';
export function PasswordInput({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  const [visible, setVisible] = useState(false);
  return <Input label="Password" type={visible ? 'text' : 'password'} autoComplete="new-password" value={value} onChange={(event) => onChange(event.target.value)} helperText="At least 12 characters." rightIcon={<button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button>} />;
}
