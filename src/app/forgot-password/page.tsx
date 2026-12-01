'use client';

import { useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!email) {
      toast.error('Por favor, insira seu email');
      return;
    }

    setLoading(true);

    try {
      // Primeiro verificar se o usuário existe no Firestore
      const checkResponse = await fetch('/api/users/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });

      const checkData = await checkResponse.json();

      // Só bloqueia se tiver certeza que não existe (status 404 e exists === false)
      if (checkResponse.status === 404 && checkData.exists === false) {
        toast.error('Este email não está cadastrado no sistema. Entre em contato com a Datamat para solicitar acesso.');
        setLoading(false);
        return;
      }

      // Se o usuário existe (ou se houve erro na verificação), enviar o email de redefinição
      await sendPasswordResetEmail(auth, email);

      setEmailSent(true);
      toast.success('Email de redefinição enviado!');
    } catch (error: unknown) {
      console.error('Erro ao enviar email de reset:', error);
      
      const firebaseError = error as { code?: string };
      if (firebaseError.code === 'auth/user-not-found') {
        toast.error('Email não encontrado no sistema');
      } else if (firebaseError.code === 'auth/invalid-email') {
        toast.error('Email inválido');
      } else {
        toast.error('Erro ao enviar email. Tente novamente');
      }
    } finally {
      setLoading(false);
    }
  };

  if (emailSent) {
    return (
      <main className="brand-page flex min-h-screen items-center justify-center p-4">
        <Card className="w-full max-w-md border-border bg-card">
          <CardHeader className="items-center text-center justify-items-center">
            <Image src="/brand/datamat-horizontal.svg" alt="DATAMAT" width={174} height={35} className="mb-5 h-auto w-44" />
            <CheckCircle2 className="h-12 w-12 text-green-500" />
            <CardTitle className="text-2xl font-heading">Email Enviado!</CardTitle>
            <CardDescription className="font-body">
              Enviamos um link de redefinição de senha para <strong>{email}</strong>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border border-primary/20 bg-primary/10 p-4">
              <div className="flex">
                <div className="flex-shrink-0">
                  <AlertTriangle className="h-5 w-5 text-primary" />
                </div>
                <div className="ml-3">
                  <p className="text-sm text-foreground/80 font-body">
                    Verifique sua caixa de entrada e também a pasta de spam.
                  </p>
                </div>
              </div>
            </div>
            <Button onClick={() => router.push('/login')} className="font-heading w-full">
              Voltar para Login
            </Button>
            <Button
              onClick={() => setEmailSent(false)}
              variant="link"
              className="font-heading w-full"
            >
              Não recebeu? Enviar novamente
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="brand-page flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="text-center">
          <Image src="/brand/datamat-horizontal.svg" alt="DATAMAT" width={174} height={35} className="mx-auto mb-5 h-auto w-44" />
          <CardTitle className="text-2xl font-heading">Esqueceu sua senha?</CardTitle>
          <CardDescription className="font-body">
            Sem problemas! Digite seu email e enviaremos um link para redefinir sua senha.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="seu@email.com"
                required
                disabled={loading}
              />
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="w-full"
            >
              {loading ? 'Enviando...' : 'Enviar Link de Redefinição'}
            </Button>
          </form>
          <div className="mt-4 text-center text-sm">
            <Link href="/login" className="underline underline-offset-4 hover:text-primary">
              Lembrou a senha? Voltar para Login
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
