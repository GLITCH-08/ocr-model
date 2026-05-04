import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider } from './contexts/AppContext';
import Header from './components/Header';
import OCRPage from './pages/OCRPage';
import DatabasePage from './pages/DatabasePage';
import './App.css';

function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <div style={{ 
          height: "100vh", 
          width: "100%",
          background: "#F8FAFC", 
          fontFamily: "'DM Sans', 'Segoe UI', sans-serif",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden"
        }}>
          {/* Google Font */}
          <style>{`
            @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Syne:wght@700;800&display=swap');
            @keyframes spin {
              0% { transform: rotate(0deg); }
              100% { transform: rotate(360deg); }
            }
            @keyframes pulse {
              0%, 100% { opacity: 1; }
              50% { opacity: 0.5; }
            }
          `}</style>
   
          {/* Header */}
          <Header />
   
          {/* Main Content - Routes */}
          <div style={{ flex: 1, overflow: "hidden" }}>
            <Routes>
              <Route path="/" element={<Navigate to="/ocr" replace />} />
              <Route path="/ocr" element={<OCRPage />} />
              <Route path="/database" element={<DatabasePage />} />
            </Routes>
          </div>
        </div>
      </BrowserRouter>
    </AppProvider>
  );
}

export default App;
