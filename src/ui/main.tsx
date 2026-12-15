import '@mantine/core/styles.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { MantineProvider, createTheme, defaultVariantColorsResolver, type CSSVariablesResolver } from '@mantine/core';
import { App } from './App.tsx';
import { controller } from './sim/controller.ts';

// Handle for automated screenshots and debugging from the browser console (read the model, seek, play).
(window as unknown as { rtctStand: unknown }).rtctStand = { controller };

// Actions use a neutral light primary ('ink'): every hue on the stand is reserved for data
// (honest / Sybil / victim, check streams, verdicts), so buttons never compete with it.
// The app is dark-only. Other colours keep Mantine's default shades; only the primary's
// dark-scheme variables are redirected to the light end of its scale.
const theme = createTheme({
  primaryColor: 'ink',
  fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  defaultRadius: 'md',
  colors: {
    dark: ['#efefef', '#c9c9c9', '#9c9c9c', '#6b6f76', '#3a3e45', '#2a2d33', '#1b1e23', '#141619', '#0f1114', '#0b0b0b'],
    ink: ['#f8f9fa', '#e9ecef', '#d7dbe0', '#c4c9cf', '#adb5bd', '#868e96', '#6b6f76', '#495057', '#343a40', '#212529'],
  },
  // A filled primary control is light, so its label is dark.
  variantColorResolver: (input) => {
    const r = defaultVariantColorsResolver(input);
    const color = input.color ?? input.theme.primaryColor;
    return color === 'ink' && input.variant === 'filled' ? { ...r, color: 'var(--mantine-color-ink-9)' } : r;
  },
});

const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {},
  dark: {
    '--mantine-color-ink-filled': 'var(--mantine-color-ink-1)',
    '--mantine-color-ink-filled-hover': 'var(--mantine-color-ink-0)',
    '--mantine-color-ink-light': 'rgba(215, 219, 224, 0.12)',
    '--mantine-color-ink-light-hover': 'rgba(215, 219, 224, 0.18)',
    '--mantine-color-ink-light-color': 'var(--mantine-color-ink-1)',
    '--mantine-color-ink-outline': 'var(--mantine-color-ink-3)',
    '--mantine-color-ink-outline-hover': 'rgba(196, 201, 207, 0.06)',
    '--mantine-color-ink-text': 'var(--mantine-color-ink-1)',
    '--mantine-primary-color-contrast': 'var(--mantine-color-ink-9)',
  },
});

createRoot(document.getElementById('root')!).render(
  <MantineProvider theme={theme} forceColorScheme="dark" cssVariablesResolver={cssVariablesResolver}>
    <App />
  </MantineProvider>,
);
