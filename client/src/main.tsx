import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource/bebas-neue/latin-400.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import './styles.css';
import { AppRoutes } from './router';

createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter><AppRoutes /></BrowserRouter></React.StrictMode>);
