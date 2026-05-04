import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import HomeIcon from '@mui/icons-material/Home';
import StorageIcon from '@mui/icons-material/Storage';
import DocumentScannerIcon from '@mui/icons-material/DocumentScanner';
import { useAppContext } from '../contexts/AppContext';

const Header = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { state, actions } = useAppContext();
  
  const isOCRMode = state.viewMode === 'ocr';
  const isDatabaseMode = state.viewMode === 'database';
  const isOnOCRPage = location.pathname === '/ocr' || location.pathname === '/';
  const isOnDatabasePage = location.pathname === '/database';

  const handleOCRClick = () => {
    if (!isOCRMode) {
      actions.setViewMode('ocr');
      navigate('/ocr');
    } else if (!isOnOCRPage) {
      navigate('/ocr');
    }
  };

  const handleDatabaseClick = () => {
    // Always navigate to database page and set database mode
    actions.setViewMode('database');
    navigate('/database');
  };

  const handleDetailsReviewClick = () => {
    actions.setViewMode('database');
    navigate('/database');
  };

  const showHomeButton = (state.step >= 2 && isOnOCRPage) || isOnDatabasePage || (state.isZipMode && isOnOCRPage);

  return (
    <header style={{ 
      background: "#fff", 
      borderBottom: "1px solid #E2E8F0", 
      padding: "0 40px", 
      display: "flex", 
      alignItems: "center", 
      justifyContent: "space-between", 
      height: 64,
      flexShrink: 0
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ width: 34, height: 34, background: "linear-gradient(135deg, #1E3A5F 0%, #2563EB 100%)", borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17.8 19.2L16 11l3.5-3.5C21 6 21 4 19.5 2.5c-1.5-1.5-3.5-1.5-5 0L11 6 2.8 4.2l-1 1 7.5 4.5L7 13H4l-1 1 3 2 2 3 1-1v-3l2.5-1.5 4.5 7.5 1-1z"/>
          </svg>
        </div>
        <span style={{ fontFamily: "'Syne', sans-serif", fontSize: 20, fontWeight: 800, color: "#0F172A", letterSpacing: "-0.02em" }}>Pilot Training</span>
        
        {/* Mode toggle section */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {isOCRMode ? (
            /* OCR Mode: Show badge + DB icon */
            <>
              <span 
                onClick={handleOCRClick}
                className="mode-badge clickable"
                style={{ 
                  fontSize: 11, 
                  fontWeight: 600, 
                  color: "#64748B", 
                  background: "#F1F5F9", 
                  padding: "3px 8px", 
                  borderRadius: 20, 
                  letterSpacing: "0.04em", 
                  textTransform: "uppercase",
                  cursor: "pointer",
                  transition: "all 0.2s"
                }}
              >
                OCR Review
              </span>
              <button
                onClick={handleDatabaseClick}
                className="mode-icon-button"
                style={{
                  background: "transparent",
                  border: "1px solid #E2E8F0",
                  borderRadius: 6,
                  padding: "4px 6px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "all 0.2s"
                }}
                title="Switch to Database View"
              >
                <StorageIcon style={{ fontSize: 16, color: "#64748B" }} />
              </button>
            </>
          ) : (
            /* Database Mode: Show OCR icon + Details Review button */
            <>
              <button
                onClick={handleOCRClick}
                className="mode-icon-button"
                style={{
                  background: "transparent",
                  border: "1px solid #E2E8F0",
                  borderRadius: 6,
                  padding: "4px 6px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "all 0.2s"
                }}
                title="Switch to OCR View"
              >
                <DocumentScannerIcon style={{ fontSize: 16, color: "#64748B" }} />
              </button>
              <button 
                onClick={handleDetailsReviewClick}
                className="mode-badge clickable"
                style={{ 
                  fontSize: 11, 
                  fontWeight: 600, 
                  color: "#64748B", 
                  background: "#F1F5F9", 
                  padding: "6px 12px", 
                  borderRadius: 20, 
                  letterSpacing: "0.04em", 
                  textTransform: "uppercase",
                  cursor: "pointer",
                  transition: "all 0.2s",
                  border: "1px solid transparent",
                  outline: "none"
                }}
              >
                Details Review
              </button>
            </>
          )}
        </div>
      </div>
      
      {showHomeButton && (
        <button 
          onClick={() => {
            actions.goToHome();
            navigate('/ocr');
          }}
          style={{ 
            background: "#2563EB", 
            color: "white", 
            border: "none", 
            padding: "8px 16px", 
            borderRadius: 6, 
            fontWeight: 600, 
            cursor: "pointer",
            fontSize: 14,
            display: "flex",
            alignItems: "center",
            gap: 6
          }}
        >
          <HomeIcon style={{ fontSize: 16 }} />
          Home
        </button>
      )}
    </header>
  );
};

export default Header;