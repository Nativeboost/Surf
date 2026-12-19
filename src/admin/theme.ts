import styled from 'styled-components';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import './typography.css';

const brand = {
  buttonPrimary500: '#6c53f5',
  buttonPrimary600: '#5541d9',
  buttonNeutral0: '#ffffff',
};
export const theme = {
  light: {
    borderRadius: '8px',
    colors: {
      ...brand,
      primary100: '#f0eeff',
      primary200: '#d9d4ff',
      primary500: '#6c53f5',
      primary600: '#5541d9',
      primary700: '#4231b2',
      neutral0: '#ffffff',
      neutral100: '#f5f7ff',
      neutral150: '#edf0fa',
      neutral200: '#dce1ef',
      neutral300: '#bbc4da',
      neutral400: '#93a0bc',
      neutral500: '#727e98',
      neutral600: '#56647e',
      neutral700: '#384561',
      neutral800: '#181e2c',
      neutral900: '#10192d',
      neutral1000: '#060a16',
      secondary100: '#e9f2ff',
      secondary200: '#ccdeff',
      secondary500: '#4b7ffc',
      secondary600: '#245ec8',
      secondary700: '#19469d',
      success100: '#e2f9ef',
      success600: '#067953',
      success700: '#005a40',
    },
  },
  dark: {
    borderRadius: '8px',
    colors: {
      ...brand,
      primary100: '#29254f',
      primary200: '#453e7a',
      primary500: '#9586ff',
      primary600: '#b3a9ff',
      primary700: '#d3ceff',
      neutral0: '#151e33',
      neutral100: '#0b1121',
      neutral150: '#202c45',
      neutral200: '#334262',
      neutral300: '#465778',
      neutral400: '#8091b2',
      neutral500: '#9dacca',
      neutral600: '#afbdd8',
      neutral700: '#d5ddf0',
      neutral800: '#f5f7ff',
      neutral900: '#ffffff',
      neutral1000: '#fff',
      secondary100: '#152d51',
      secondary200: '#204377',
      secondary500: '#70a2ff',
      secondary600: '#94baff',
      secondary700: '#bbd4ff',
      success100: '#123c36',
      success600: '#5bdba4',
      success700: '#92efc9',
      danger100: '#462335',
      danger600: '#ff9eb3',
      danger700: '#ffc1cf',
      warning100: '#3f331c',
      warning600: '#ffd285',
      warning700: '#ffe4b1',
    },
  },
};

// Read the active Strapi theme so custom finance screens follow the user's preference.
export const SurfPage = styled.main`
  color-scheme: ${(p) => p.theme.colorScheme};
  --bg: ${(p) => p.theme.colors.neutral100};
  --panel: ${(p) => p.theme.colors.neutral0};
  --ink: ${(p) => p.theme.colors.neutral800};
  --line: ${(p) => p.theme.colors.neutral200};
  --muted: ${(p) => p.theme.colors.neutral600};
  --primary: ${(p) => p.theme.colors.buttonPrimary600};
  --link: ${(p) => p.theme.colors.primary600};
  --soft: ${(p) => p.theme.colors.primary100};
  --tint: ${(p) => p.theme.colors.success100};
  --ok: ${(p) => p.theme.colors.success700};
  --warn: ${(p) => p.theme.colors.danger100};
  --bad: ${(p) => p.theme.colors.danger700};
  --pending-bg: ${(p) => p.theme.colors.warning100};
  --pending: ${(p) => p.theme.colors.warning700};
`;
