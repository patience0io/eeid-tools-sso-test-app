import React from 'react';
import ReactDOM from 'react-dom/client';
import 'virtual:branding.css';
import './styles/index.css';
import './styles/portal.css';
import App from './App.jsx';

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
);
