import React, { useState, useEffect } from 'react';
import { useAppContext } from '../contexts/AppContext';
import StorageIcon from '@mui/icons-material/Storage';
import TableViewIcon from '@mui/icons-material/TableView';
import RefreshIcon from '@mui/icons-material/Refresh';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import { saveAs } from 'file-saver';
import axios from 'axios';

const API_BASE_URL = '';

// Loading component
const LoadingTable = () => (
  <div style={{ 
    display: "flex", 
    flexDirection: "column", 
    alignItems: "center", 
    justifyContent: "center", 
    padding: "80px 20px",
    color: "#64748B" 
  }}>
    <div style={{
      width: 40,
      height: 40, 
      border: "3px solid #E2E8F0",
      borderTop: "3px solid #2563EB",
      borderRadius: "50%",
      animation: "spin 1s linear infinite",
      marginBottom: 20
    }} />
    <p style={{ fontSize: 16, fontWeight: 500 }}>Loading training records...</p>
  </div>
);

// Export records to Excel (CSV)
const exportToExcel = (records) => {
  const headers = [
    'Date',
    'Training Type',
    'Trainee Name',
    'IGA',
    'TRB Members',
    'Total Flying Experience',
    'Experience on Type',
    'Total PIC Experience',
    'TRB Review & Decision',
    'VP Training Remarks'
  ];

  const fieldIds = [
    'Date',
    'Training Type',
    'Trainee Name',
    'IGA',
    'TRB Members',
    'Total Flying Experience',
    'Experience on Type',
    'Total PIC Experience',
    'TRB Review & Decision',
    'VP Training Remarks'
  ];

  const csvContent = [
    headers.join(','),
    ...records.map(record =>
      fieldIds.map(id => `"${(record[id] || '').toString().replace(/"/g, '""')}"`).join(',')
    )
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  saveAs(blob, `training_records_${new Date().toISOString().slice(0, 10)}.csv`);
};

// Table component for displaying records
const DatabaseTable = ({ records, onRefresh, loading }) => {
  const fields = [
    { id: 'Date', label: 'Date', width: '100px' },
    { id: 'Training Type', label: 'Training Type', width: '140px' },
    { id: 'Trainee Name', label: 'Trainee Name', width: '140px' },
    { id: 'IGA', label: 'IGA', width: '80px' },
    { id: 'TRB Members', label: 'TRB Members', width: '160px' },
    { id: 'Total Flying Experience', label: 'Total Flying Experience', width: '140px' },
    { id: 'Experience on Type', label: 'Experience on Type', width: '140px' },
    { id: 'Total PIC Experience', label: 'Total PIC Experience', width: '140px' },
    { id: 'TRB Review & Decision', label: 'TRB Review & Decision', width: '180px' },
    { id: 'VP Training Remarks', label: 'VP Training Remarks', width: '180px' }
  ];

  return (
    <div style={{
      background: "white",
      borderRadius: 12,
      padding: 20,
      boxShadow: "0 4px 6px rgba(0, 0, 0, 0.05)",
      border: "1px solid #E2E8F0",
      margin: "0 20px"
    }}>
      {/* Table Header */}
      <div style={{ 
        display: "flex", 
        justifyContent: "space-between", 
        alignItems: "center", 
        marginBottom: 20,
        paddingBottom: 15,
        borderBottom: "2px solid #F1F5F9"
      }}>
        <div>
          <h3 style={{ 
            fontSize: 18, 
            fontWeight: 700, 
            color: '#1E293B', 
            margin: '0 0 5px 0' 
          }}>
            Training Records Database ({records.length})
          </h3>
          <p style={{ 
            fontSize: 13, 
            color: '#64748B', 
            margin: 0 
          }}>
            Live data from MongoDB • Last updated: {new Date().toLocaleTimeString()}
          </p>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button 
            onClick={() => exportToExcel(records)}
            disabled={records.length === 0}
            style={{
              background: records.length === 0 ? "#9CA3AF" : "#16A34A",
              color: "white",
              border: "none",
              padding: "8px 16px",
              borderRadius: 6,
              fontWeight: 600,
              cursor: records.length === 0 ? "not-allowed" : "pointer",
              fontSize: 13,
              display: "flex",
              alignItems: "center",
              gap: 6,
              transition: "all 0.2s"
            }}
          >
            <FileDownloadIcon style={{ fontSize: 16 }} />
            Export Excel
          </button>
          <button 
            onClick={onRefresh}
            disabled={loading}
            style={{
              background: loading ? "#9CA3AF" : "#2563EB",
              color: "white",
              border: "none",
              padding: "8px 16px",
              borderRadius: 6,
              fontWeight: 600,
              cursor: loading ? "not-allowed" : "pointer",
              fontSize: 13,
              display: "flex",
              alignItems: "center",
              gap: 6,
              transition: "all 0.2s"
            }}
          >
            <RefreshIcon style={{ fontSize: 16 }} />
            {loading ? 'Refreshing...' : 'Refresh Data'}
          </button>
        </div>
      </div>
      
      {/* Table */}
      <div style={{ 
        overflowX: "auto", 
        borderRadius: 8, 
        border: "1px solid #E2E8F0" 
      }}>
        <table style={{ 
          width: "100%", 
          borderCollapse: "collapse", 
          background: "white", 
          fontSize: 13 
        }}>
          {/* Table Head */}
          <thead>
            <tr>
              <th style={{ 
                background: "#F8FAFC", 
                color: "#475569", 
                fontWeight: 600,
                padding: "12px 8px", 
                borderBottom: "2px solid #E2E8F0",
                position: "sticky",
                top: 0,
                zIndex: 10,
                minWidth: "40px",
                textAlign: "center"
              }}>
                #
              </th>
              {fields.map(field => (
                <th key={field.id} style={{ 
                  background: "#F8FAFC", 
                  color: "#475569", 
                  fontWeight: 600, 
                  textAlign: "left", 
                  padding: "12px 8px", 
                  borderBottom: "2px solid #E2E8F0",
                  position: "sticky",
                  top: 0,
                  zIndex: 10,
                  minWidth: field.width,
                  maxWidth: field.width
                }}>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>
                    {field.label}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          
          {/* Table Body */}
          <tbody>
            {records.map((record, index) => (
              <tr key={index} style={{ 
                borderBottom: "1px solid #F1F5F9",
                transition: "background-color 0.2s"
              }}>
                <td style={{ 
                  textAlign: "center", 
                  fontWeight: 600, 
                  color: "#64748B", 
                  fontSize: "14px",
                  padding: "12px 8px"
                }}>
                  {index + 1}
                </td>
                {fields.map(field => (
                  <td key={field.id} style={{ 
                    padding: "12px 8px", 
                    borderBottom: "1px solid #F1F5F9",
                    verticalAlign: "top",
                    maxWidth: field.width,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    color: "#1E293B"
                  }}>
                    <div style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      width: "100%",
                      color: "#1E293B"
                    }} 
                    title={record[field.id] || 'N/A'}>
                      {record[field.id] || (
                        <span style={{ color: '#9CA3AF', fontStyle: 'italic' }}>
                          N/A
                        </span>
                      )}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      
      {/* Empty state */}
      {records.length === 0 && !loading && (
        <div style={{ 
          textAlign: "center", 
          padding: "60px 20px",
          color: "#64748B" 
        }}>
          <TableViewIcon style={{ fontSize: 48, marginBottom: 16, color: "#CBD5E1" }} />
          <h4 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8, color: "#475569" }}>
            No Training Records Found
          </h4>
          <p style={{ fontSize: 14, margin: 0 }}>
            Upload some PDFs through the OCR workflow to see training records here.
          </p>
        </div>
      )}
    </div>
  );
};

const DatabasePage = () => {
  const { state } = useAppContext();
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchTrainingRecords = async () => {
    try {
      setLoading(true);
      setError('');
      
      console.log('🔍 Fetching training records from MongoDB...');
      const response = await axios.get(`${API_BASE_URL}/get_training_records`);
      
      if (response.data.success) {
        setRecords(response.data.records || []);
        console.log(`✅ Fetched ${response.data.total_count} training records`);
      } else {
        setError('Failed to fetch training records');
        console.error('❌ Failed to fetch training records:', response.data);
      }
    } catch (err) {
      console.error('❌ Error fetching training records:', err);
      setError(err.response?.data?.detail || 'Error connecting to database');
    } finally {
      setLoading(false);
    }
  };

  // Fetch data on component mount
  useEffect(() => {
    fetchTrainingRecords();
  }, []);

  const handleRefresh = () => {
    fetchTrainingRecords();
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
      {/* CSS animations */}
      <style>{`
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `}</style>
      
      {/* Main Content */}
      <main style={{ 
        padding: "20px 0", 
        flex: 1, 
        overflow: "auto",
        display: "flex",
        flexDirection: "column"
      }}>
        {/* Error Display */}
        {error && (
          <div style={{
            background: "#FEE2E2",
            border: "1px solid #EF4444",
            borderRadius: 8,
            padding: "12px 16px",
            margin: "0 20px 20px 20px",
            color: "#991B1B",
            fontSize: 14,
            fontWeight: 500
          }}>
            ⚠️ {error}
          </div>
        )}

        {/* Table Content */}
        <div style={{ flex: 1, overflow: "auto" }}>
          {loading && records.length === 0 ? (
            <LoadingTable />
          ) : (
            <DatabaseTable 
              records={records} 
              onRefresh={handleRefresh}
              loading={loading}
            />
          )}
        </div>
      </main>
    </div>
  );
};

export default DatabasePage;