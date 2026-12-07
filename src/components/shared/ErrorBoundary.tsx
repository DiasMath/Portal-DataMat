"use client";

import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("[ErrorBoundary]", error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      return (
        <div className="grid min-h-[300px] place-items-center rounded-2xl border border-border p-8 text-center">
          <div>
            <AlertTriangle className="mx-auto size-9 text-destructive" />
            <h3 className="mt-4 font-display text-lg font-semibold">Algo deu errado</h3>
            <p className="mt-2 max-w-md text-sm text-muted-foreground">
              {this.state.error?.message || "Um erro inesperado ocorreu. Tente novamente."}
            </p>
            <Button className="mt-4" variant="outline" onClick={this.handleReset}>
              <RefreshCw className="mr-2 size-4" />
              Tentar novamente
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
