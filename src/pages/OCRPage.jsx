import React, { useRef, useEffect } from 'react';
import ReactDOM from 'react-dom';
import { useDropzone } from 'react-dropzone';
import axios from 'axios';
import { saveAs } from 'file-saver';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import StorageIcon from '@mui/icons-material/Storage';
import { useAppContext } from '../contexts/AppContext';

const API_BASE_URL = '';

function ConfidencePill({ confidence }) {
  const pct = Math.round(confidence * 100);
  let bg, text, dot;
  if (confidence >= 0.85) { bg = "#DCFCE7"; text = "#166534"; dot = "#22C55E"; }
  else if (confidence >= 0.65) { bg = "#FEF9C3"; text = "#854D0E"; dot = "#EAB308"; }
  else { bg = "#FEE2E2"; text = "#991B1B"; dot = "#EF4444"; }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 20, background: bg, fontSize: 11, fontWeight: 600, color: text, letterSpacing: "0.02em" }}>
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: dot, flexShrink: 0 }} />
      {pct}%
    </span>
  );
}

function FieldRow({ field, onChange }) {
  const conf = field.confidence || 0.95; // Default confidence for extracted fields
  let borderColor = conf >= 0.85 ? "#BBF7D0" : conf >= 0.65 ? "#FDE68A" : "#FECACA";
  let bgColor = conf >= 0.85 ? "#F0FDF4" : conf >= 0.65 ? "#FFFBEB" : "#FFF5F5";
 
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
        <label style={{ fontSize: 11, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.07em" }}>
          {field.label}
        </label>
        <ConfidencePill confidence={conf} />
      </div>
      <input
        value={field.value}
        onChange={e => onChange(field.id, e.target.value)}
        style={{
          width: "100%", boxSizing: "border-box", padding: "9px 12px",
          border: `1.5px solid ${borderColor}`, borderRadius: 8,
          background: bgColor, fontSize: 13.5, color: "#1E293B",
          fontFamily: "inherit", outline: "none", transition: "border 0.2s",
          fontWeight: 500,
        }}
        onFocus={e => e.target.style.borderColor = "#3B82F6"}
        onBlur={e => e.target.style.borderColor = borderColor}
      />
    </div>
  );
}

// Table cell component for editable fields
function EditableCell({ field, value, onChange, placeholder }) {
  const [isEditing, setIsEditing] = React.useState(false);
  const [editValue, setEditValue] = React.useState(value || '');
  const [popupStyle, setPopupStyle] = React.useState({});
  const cellRef = React.useRef();
  const textareaRef = React.useRef();

  React.useEffect(() => {
    setEditValue(value || '');
  }, [value]);

  React.useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    }
  }, [isEditing]);

  const handleOpen = () => {
    if (cellRef.current) {
      const rect = cellRef.current.getBoundingClientRect();
      const popupWidth = Math.max(280, rect.width);
      const margin = 8;
      const minHeight = 170;
      const spaceBelow = window.innerHeight - rect.bottom - margin;
      const spaceAbove = rect.top - margin;

      let posStyle, availableHeight;
      if (spaceBelow >= minHeight || spaceBelow >= spaceAbove) {
        // Open below the cell
        availableHeight = spaceBelow;
        posStyle = { top: rect.bottom + 4 };
      } else {
        // Open above the cell — anchor bottom so popup grows upward
        availableHeight = spaceAbove;
        posStyle = { bottom: window.innerHeight - rect.top + 4 };
      }

      let left = rect.left;
      if (left + popupWidth > window.innerWidth - 16) {
        left = window.innerWidth - popupWidth - 16;
      }

      setPopupStyle({ position: 'fixed', ...posStyle, left, width: popupWidth, maxHeight: availableHeight, zIndex: 9999 });
    }
    setIsEditing(true);
  };

  const handleSave = () => {
    onChange(field, editValue);
    setIsEditing(false);
  };

  const handleCancel = () => {
    setEditValue(value || '');
    setIsEditing(false);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') { handleCancel(); }
    if (e.key === 'Enter' && e.ctrlKey) { handleSave(); }
  };

  const popup = isEditing ? ReactDOM.createPortal(
    <>
      {/* Backdrop */}
      <div
        onMouseDown={handleSave}
        style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
      />
      {/* Popup */}
      <div style={{
        ...popupStyle,
        background: 'white',
        border: '2px solid #3B82F6',
        borderRadius: 8,
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        overflow: 'hidden',
      }}>
        <textarea
          ref={textareaRef}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onKeyDown={handleKeyDown}
          style={{
            width: '100%',
            minHeight: 80,
            maxHeight: Math.max(80, (popupStyle.maxHeight || 400) - 68),
            padding: '8px',
            border: '1px solid #CBD5E1',
            borderRadius: 4,
            fontSize: '13px',
            fontFamily: 'inherit',
            outline: 'none',
            resize: 'vertical',
            boxSizing: 'border-box',
            color: '#ffffff',
            lineHeight: '1.5',
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: '#94A3B8' }}>Ctrl+Enter to save • Esc to cancel</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              onMouseDown={(e) => { e.preventDefault(); handleCancel(); }}
              style={{ padding: '4px 12px', fontSize: 12, border: '1px solid #E2E8F0', borderRadius: 4, cursor: 'pointer', background: 'white', color: '#64748B', outline: 'none' }}
            >
              Cancel
            </button>
            <button
              onMouseDown={(e) => { e.preventDefault(); handleSave(); }}
              style={{ padding: '4px 12px', fontSize: 12, border: 'none', borderRadius: 4, cursor: 'pointer', background: '#3B82F6', color: 'white', fontWeight: 600, outline: 'none' }}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  ) : null;

  return (
    <>
      <div
        ref={cellRef}
        onClick={handleOpen}
        style={{
          padding: '8px',
          height: '60px',
          cursor: 'pointer',
          border: `1px solid ${isEditing ? '#3B82F6' : '#E2E8F0'}`,
          backgroundColor: isEditing ? '#EFF6FF' : '#FFFFFF',
          borderRadius: '4px',
          fontSize: '13px',
          color: '#1E293B',
          display: 'flex',
          alignItems: 'flex-start',
          transition: 'all 0.2s',
          overflow: 'hidden',
          boxSizing: 'border-box',
          lineHeight: '1.4'
        }}
        title={`${value || placeholder} - Click to edit`}
      >
        <div style={{
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          display: '-webkit-box',
          WebkitLineClamp: 3,
          WebkitBoxOrient: 'vertical',
          width: '100%'
        }}>
          {value || (
            <span style={{ color: '#9CA3AF', fontStyle: 'italic' }}>
              {placeholder}
            </span>
          )}
        </div>
      </div>
      {popup}
    </>
  );
}

const TrainingRecordsTable = ({ records, onUpdate, onAdd, onRemove }) => {
  const fields = [
    { id: 'date', label: 'Date' },
    { id: 'training_type', label: 'Training Type' },
    { id: 'trainee_name', label: 'Trainee Name' },
    { id: 'iga', label: 'IGA' },
    { id: 'trb_members', label: 'TRB Members' },
    { id: 'total_flying_experience', label: 'Total Flying Experience' },
    { id: 'total_experience_on_type', label: 'Experience on Type' },
    { id: 'total_pic_experience', label: 'Total PIC Experience' },
    { id: 'review_decision_trb', label: 'TRB Review & Decision' },
    { id: 'remarks_vp_pilots', label: 'VP Training Remarks' }
  ];

  const handleCellChange = (recordIndex, field, value) => {
    const updatedRecord = { ...records[recordIndex], [field]: value };
    onUpdate(recordIndex, updatedRecord);
  };

  return (
    <div className="training-table-container">
      <div className="table-header-actions">
        <h3 style={{ fontSize: 18, fontWeight: 700, color: '#1E293B', margin: '0 0 15px 0' }}>Training Records ({records.length})</h3>
        <div style={{ display: 'flex', gap: 12, marginBottom: 15 }}>
          <button onClick={onAdd} className="add-record-btn">
            ➕ Add Record
          </button>
        </div>
      </div>
      
      <div className="table-wrapper">
        <table className="training-table">
          <thead>
            <tr>
              <th style={{ minWidth: '40px', textAlign: 'center' }}>#</th>
              {fields.map(field => (
                <th key={field.id} style={{ minWidth: '140px', maxWidth: '180px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>{field.label}</span>
                </th>
              ))}
              <th style={{ minWidth: '60px', textAlign: 'center' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {records.map((record, index) => (
              <tr key={index}>
                <td style={{ textAlign: 'center', fontWeight: 600, color: '#64748B', fontSize: '14px' }}>
                  {index + 1}
                </td>
                {fields.map(field => (
                  <td key={field.id}>
                    <EditableCell
                      field={field.id}
                      value={record[field.id]}
                      onChange={(fieldId, value) => handleCellChange(index, fieldId, value)}
                      placeholder={`Enter ${field.label.toLowerCase()}...`}
                    />
                  </td>
                ))}
                <td style={{ textAlign: 'center' }}>
                  {records.length > 1 && (
                    <button
                      onClick={() => onRemove(index)}
                      className="remove-record-btn"
                      title="Remove record"
                    >
                      🗑️
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const OCRPage = () => {
  const { state, actions } = useAppContext();
  const fileRef = useRef();

  // Derive active file state in ZIP mode
  const activeFile = state.isZipMode
    ? state.files.find(f => f.id === state.activeFileId) || null
    : null;

  // Unified accessors: in zip mode read from activeFile, else from top-level state
  const currentStep = state.isZipMode ? (activeFile?.step ?? 0) : state.step;
  const currentFile = state.isZipMode ? (activeFile?.file ?? null) : state.file;
  const currentPdfUrl = state.isZipMode ? (activeFile?.pdfUrl ?? null) : state.pdfUrl;
  const currentProgress = state.isZipMode ? (activeFile?.progress ?? 0) : state.progress;
  const currentRecords = state.isZipMode ? (activeFile?.trainingRecords ?? []) : state.trainingRecords;
  const currentError = state.isZipMode ? (activeFile?.error ?? '') : state.error;
  const currentSuccess = state.isZipMode ? (activeFile?.success ?? '') : state.success;
  const hasFile = state.isZipMode ? state.files.length > 0 : !!state.file;

  const handleFileSelect = (event) => {
    const selectedFile = event.target.files[0];
    if (!selectedFile) return;
    if (selectedFile.type === 'application/pdf' || selectedFile.name.toLowerCase().endsWith('.pdf')) {
      actions.processNewFile(selectedFile);
    } else if (selectedFile.type === 'application/zip' || selectedFile.type === 'application/x-zip-compressed' || selectedFile.name.toLowerCase().endsWith('.zip')) {
      actions.processZipFile(selectedFile);
    }
    event.target.value = '';
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: {
      'application/pdf': ['.pdf'],
      'application/zip': ['.zip'],
      'application/x-zip-compressed': ['.zip']
    },
    multiple: false,
    onDrop: (acceptedFiles) => {
      const selectedFile = acceptedFiles[0];
      if (!selectedFile) return;
      if (selectedFile.type === 'application/pdf' || selectedFile.name.toLowerCase().endsWith('.pdf')) {
        actions.processNewFile(selectedFile);
      } else if (selectedFile.type === 'application/zip' || selectedFile.type === 'application/x-zip-compressed' || selectedFile.name.toLowerCase().endsWith('.zip')) {
        actions.processZipFile(selectedFile);
      }
    }
  });

  // Auto-process single PDF when file is selected
  useEffect(() => {
    if (!state.isZipMode && state.file && state.step === 0) {
      console.log('Auto-starting processing for:', state.file.name);
      setTimeout(() => actions.startProcessing(), 200);
    }
  }, [state.file, state.step, state.isZipMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-start ZIP sequential processing when zip mode activates (only if no file has been touched yet)
  useEffect(() => {
    const allPending = state.files.length > 0 && state.files.every(f => f.step === 0 && !f.error);
    if (state.isZipMode && allPending && !state.zipProcessing) {
      console.log('Auto-starting ZIP processing for', state.files.length, 'files');
      setTimeout(() => actions.startZipProcessing(), 200);
    }
  }, [state.isZipMode, state.files.length, state.zipProcessing]); // eslint-disable-line react-hooks/exhaustive-deps

  const downloadExcel = () => {
    if (currentRecords.length === 0) {
      if (state.isZipMode && activeFile) actions.updateFileState(activeFile.id, { error: 'No training records to download' });
      else actions.setError('No training records to download');
      return;
    }

    const headers = [
      'Date',
      'Training Type', 
      'Trainee Name',
      'IGA',
      'TRB Members',
      'Total Flying Experience',
      'Total Experience on Type',
      'Total PIC Experience', 
      'Review and Decision by TRB',
      'Remarks by VP Pilots Training'
    ];

    const csvContent = [
      headers.join(','),
      ...currentRecords.map(record => [
        record.date || '',
        record.training_type || '',
        record.trainee_name || '',
        record.iga || '',
        record.trb_members || '',
        record.total_flying_experience || '',
        record.total_experience_on_type || '',
        record.total_pic_experience || '',
        record.review_decision_trb || '',
        record.remarks_vp_pilots || ''
      ].map(field => `"${field}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const fileName = state.isZipMode && activeFile 
      ? activeFile.name.replace('.pdf', '_records.csv') 
      : 'pilot_training_records.csv';
    saveAs(blob, fileName);
  };

  const addToDatabase = async () => {
    if (currentRecords.length === 0) {
      if (state.isZipMode && activeFile) actions.updateFileState(activeFile.id, { error: 'No training records to add to database' });
      else actions.setError('No training records to add to database');
      return;
    }

    try {
      actions.setProcessing(true);
      if (state.isZipMode && activeFile) actions.updateFileState(activeFile.id, { error: '', success: '' });
      else actions.setError('');
      
      const response = await axios.post(`${API_BASE_URL}/add_to_db`, {
        training_records: currentRecords
      });
      
      if (response.data.success) {
        if (state.isZipMode && activeFile) actions.updateFileState(activeFile.id, { success: `Successfully added ${response.data.records_added} records to database` });
        else actions.setSuccess(`Successfully added ${response.data.records_added} records to database`);
      } else {
        if (state.isZipMode && activeFile) actions.updateFileState(activeFile.id, { error: 'Failed to add records to database' });
        else actions.setError('Failed to add records to database');
      }
    } catch (error) {
      console.error('Database upload error:', error);
      const errMsg = error.response?.data?.detail || 'Error adding records to database';
      if (state.isZipMode && activeFile) actions.updateFileState(activeFile.id, { error: errMsg });
      else actions.setError(errMsg);
    } finally {
      actions.setProcessing(false);
    }
  };

  return (
    <div style={{ 
      height: "100%", 
      width: "100%",
      background: "#F8FAFC", 
      fontFamily: "'DM Sans', 'Segoe UI', sans-serif",
      display: "flex",
      flexDirection: "column",
      overflow: "hidden"
    }}>
      {/* Hidden file input for upload button */}
      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.zip"
        onChange={handleFileSelect}
        style={{ display: 'none' }}
      />
 
      {/* ZIP Tab Bar */}
      {state.isZipMode && state.files.length > 0 && (
        <div className="zip-tab-bar">
          <div className="zip-tab-bar-inner">
            {state.files.map((f, i) => {
              const isActive = f.id === state.activeFileId;
              let statusIcon;
              if (f.step === 2) statusIcon = '✅';
              else if (f.step === 1) statusIcon = '🔄';
              else if (f.error) statusIcon = '❌';
              else statusIcon = '⏳';
              return (
                <button
                  key={f.id}
                  className={`zip-tab ${isActive ? 'zip-tab-active' : ''}`}
                  onClick={() => actions.setActiveFile(f.id)}
                  title={f.name}
                >
                  <span className="zip-tab-icon">{statusIcon}</span>
                  <span className="zip-tab-name">{f.name.length > 22 ? f.name.slice(0, 19) + '...' : f.name}</span>
                </button>
              );
            })}
          </div>
          <div className="zip-progress-summary">
            {state.files.filter(f => f.step === 2).length}/{state.files.length} processed
          </div>
        </div>
      )}
 
      {/* Main Content */}
      <main style={{ 
        padding: hasFile ? "0" : "32px 40px", 
        maxWidth: hasFile ? "none" : 1400, 
        margin: hasFile ? "0" : "0 auto", 
        flex: 1, 
        overflow: "hidden",
        width: "100%",
        display: hasFile ? "flex" : "block"
      }}>

        {/* PDF Viewer Panel - Left Side */}
        {hasFile && currentPdfUrl && (
          <div className="pdf-viewer-panel">
            <div className="pdf-viewer-header">
              <h3>📄 {currentFile?.name || (activeFile?.name ?? '')}</h3>
            </div>
            <div className="pdf-viewer-content">
              <iframe 
                key={state.isZipMode ? state.activeFileId : 'single'}
                src={currentPdfUrl} 
                width="100%" 
                height="100%" 
                title="PDF Viewer"
                style={{ border: "none", borderRadius: "8px" }}
              />
            </div>
          </div>
        )}

        {/* Processing/Results Panel - Right Side */}
        <div className={hasFile ? "processing-panel" : ""}>
 
        {/* STEP 0: Upload */}
        {currentStep === 0 && !hasFile && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
            <div
              {...getRootProps()}
              style={{
                width: "100%", maxWidth: 560, border: `2px dashed ${isDragActive ? "#2563EB" : "#CBD5E1"}`,
                borderRadius: 20, padding: "60px 40px", textAlign: "center", cursor: "pointer",
                background: isDragActive ? "#EFF6FF" : "#fff", transition: "all 0.2s",
                boxShadow: isDragActive ? "0 0 0 4px #DBEAFE" : "none"
              }}>
              <input {...getInputProps()} />
              <div style={{ width: 64, height: 64, background: "#EFF6FF", borderRadius: 16, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 20px" }}>
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#2563EB" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14,2 14,8 20,8"/><line x1="12" y1="18" x2="12" y2="12"/><polyline points="9,15 12,12 15,15"/>
                </svg>
              </div>
              <p style={{ fontSize: 17, fontWeight: 700, color: "#1E293B", marginBottom: 6 }}>Drop your PDF or ZIP here</p>
              <p style={{ fontSize: 13, color: "#64748B", marginBottom: 20 }}>or click to browse files</p>
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                <span style={{ fontSize: 12, color: "#94A3B8", background: "#F8FAFC", padding: "4px 12px", borderRadius: 20, border: "1px solid #E2E8F0" }}>PDF files</span>
                <span style={{ fontSize: 12, color: "#94A3B8", background: "#F8FAFC", padding: "4px 12px", borderRadius: 20, border: "1px solid #E2E8F0" }}>ZIP (max 10 PDFs)</span>
              </div>
            </div>
            {state.error && (
              <div style={{ marginTop: 16, padding: "10px 20px", background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 8, color: "#991B1B", fontSize: 13, fontWeight: 500, maxWidth: 560 }}>
                {state.error}
              </div>
            )}
          </div>
        )}

        {/* STEP 1: Processing */}
        {currentStep === 1 && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: hasFile ? "100%" : "60vh", padding: hasFile ? "40px" : "0" }}>
            <div style={{ textAlign: "center", maxWidth: 400 }}>
              <div style={{ width: 80, height: 80, background: "#EFF6FF", borderRadius: 20, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 30px", animation: "pulse 2s infinite" }}>
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#2563EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10"/><path d="M8 12l2 2 4-4"/>
                </svg>
              </div>
              <h2 style={{ fontSize: 24, fontWeight: 700, color: "#1E293B", marginBottom: 12 }}>Processing Document</h2>
              <p style={{ fontSize: 14, color: "#64748B", marginBottom: 30 }}>Extracting pilot training data from {currentFile?.name || (activeFile?.name ?? '')}</p>
              
              <div style={{ background: "#F1F5F9", borderRadius: 12, height: 8, overflow: "hidden", marginBottom: 15 }}>
                <div style={{ width: `${currentProgress}%`, height: "100%", background: "linear-gradient(90deg, #2563EB, #3B82F6)", transition: "width 0.3s", borderRadius: 12 }} />
              </div>
              <p style={{ fontSize: 12, color: "#64748B" }}>{Math.round(currentProgress)}% complete</p>
            </div>
          </div>
        )}

        {/* ZIP mode: Pending / Error state for a tab that hasn't been processed yet */}
        {state.isZipMode && currentStep === 0 && hasFile && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100%", padding: "40px" }}>
            <div style={{ textAlign: "center", maxWidth: 400 }}>
              {currentError ? (
                <>
                  <div style={{ width: 80, height: 80, background: "#FEF2F2", borderRadius: 20, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 30px" }}>
                    <span style={{ fontSize: 36 }}>❌</span>
                  </div>
                  <h2 style={{ fontSize: 24, fontWeight: 700, color: "#991B1B", marginBottom: 12 }}>Processing Failed</h2>
                  <p style={{ fontSize: 14, color: "#64748B", marginBottom: 16 }}>{currentError}</p>
                </>
              ) : (
                <>
                  <div style={{ width: 80, height: 80, background: "#F8FAFC", borderRadius: 20, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 30px" }}>
                    <span style={{ fontSize: 36 }}>⏳</span>
                  </div>
                  <h2 style={{ fontSize: 24, fontWeight: 700, color: "#1E293B", marginBottom: 12 }}>Waiting in Queue</h2>
                  <p style={{ fontSize: 14, color: "#64748B" }}>This file will be processed automatically</p>
                </>
              )}
            </div>
          </div>
        )}

        {/* STEP 2: Review - Table Format */}
        {currentStep >= 2 && currentRecords.length > 0 && (
          <div style={{ padding: hasFile ? "20px 30px" : "20px 0", overflow: "auto", height: "100%" }}>
            <div style={{ marginBottom: 20, textAlign: "center" }}>
              <h2 style={{ fontSize: 28, fontWeight: 700, color: "#1E293B", marginBottom: 8 }}>Review Extracted Data</h2>
              <p style={{ fontSize: 14, color: "#64748B" }}>Click on any cell to edit the extracted training records</p>
            </div>

            <TrainingRecordsTable
              records={currentRecords}
              onUpdate={state.isZipMode && activeFile
                ? (index, updatedRecord) => {
                    const newRecords = [...currentRecords];
                    newRecords[index] = updatedRecord;
                    actions.updateFileState(activeFile.id, { trainingRecords: newRecords });
                  }
                : actions.updateRecord
              }
              onAdd={state.isZipMode && activeFile
                ? () => {
                    const newRecord = { date: '', training_type: '', trainee_name: '', iga: '', trb_members: '', total_flying_experience: '', total_experience_on_type: '', total_pic_experience: '', review_decision_trb: '', remarks_vp_pilots: '' };
                    actions.updateFileState(activeFile.id, { trainingRecords: [...currentRecords, newRecord] });
                  }
                : actions.addNewRecord
              }
              onRemove={state.isZipMode && activeFile
                ? (index) => {
                    actions.updateFileState(activeFile.id, { trainingRecords: currentRecords.filter((_, i) => i !== index) });
                  }
                : actions.removeRecord
              }
            />
            
            <div style={{ display: "flex", justifyContent: "center", gap: 20, marginTop: 20, paddingTop: 20, borderTop: "1px solid #E2E8F0" }}>
              <button 
                onClick={downloadExcel} 
                className="download-excel-btn"
              >
                <FileDownloadIcon style={{ fontSize: 18 }} />
                Download Excel
              </button>
              <button 
                onClick={addToDatabase}
                className="add-to-db-btn"
                disabled={state.processing}
              >
                <StorageIcon style={{ fontSize: 18 }} />
                {state.processing ? 'Adding to DB...' : 'Add to DB'}
              </button>
            </div>
          </div>
        )}

        </div>
      </main>
    </div>
  );
};

export default OCRPage;