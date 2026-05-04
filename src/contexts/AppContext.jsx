import React, { createContext, useContext, useReducer, useCallback, useRef } from 'react';
import axios from 'axios';
import JSZip from 'jszip';

const API_BASE_URL = '';

const MAX_ZIP_FILE_SIZE_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_ENTRY_COUNT = 10;
const MAX_ZIP_PDF_COUNT = 10;
const MAX_PDF_UNCOMPRESSED_SIZE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_SIZE_BYTES = 100 * 1024 * 1024;

const getSecureRandomFraction = () => {
  const randomValues = new Uint32Array(1);
  crypto.getRandomValues(randomValues);
  return randomValues[0] / (0xffffffff + 1);
};

const isSafeZipEntryPath = (entryPath) => {
  if (!entryPath || entryPath.includes('\\')) {
    return false;
  }

  const normalizedSegments = entryPath.split('/').filter(Boolean);
  return normalizedSegments.length > 0 && normalizedSegments.every(segment => segment !== '.' && segment !== '..');
};

const getEntryUncompressedSize = (entry) => entry?._data?.uncompressedSize ?? entry?._data?.length ?? 0;

const validateZipUpload = (zipFile) => {
  if (!(zipFile instanceof File) || !zipFile.name.toLowerCase().endsWith('.zip')) {
    return 'Please select a valid ZIP archive.';
  }

  if (zipFile.size > MAX_ZIP_FILE_SIZE_BYTES) {
    return 'ZIP file is too large. Maximum allowed size is 50 MB.';
  }

  return null;
};

const ZIP_LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const ZIP_CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const ZIP_EMPTY_ARCHIVE_SIGNATURE = 0x06054b50;
const ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const ZIP64_ENTRY_COUNT_SENTINEL = 0xffff;
const ZIP64_SIZE_SENTINEL = 0xffffffff;
const MAX_ZIP_COMMENT_LENGTH = 0xffff;

const hasSupportedZipSignature = (zipBuffer) => {
  if (zipBuffer.byteLength < 4) {
    return false;
  }

  const signature = new DataView(zipBuffer).getUint32(0, true);
  return signature === ZIP_LOCAL_FILE_HEADER_SIGNATURE || signature === ZIP_EMPTY_ARCHIVE_SIGNATURE;
};

const findEndOfCentralDirectoryOffset = (dataView) => {
  const minimumRecordSize = 22;
  const maxCommentSearchLength = minimumRecordSize + MAX_ZIP_COMMENT_LENGTH;
  const searchStart = Math.max(0, dataView.byteLength - maxCommentSearchLength);

  for (let offset = dataView.byteLength - minimumRecordSize; offset >= searchStart; offset -= 1) {
    if (dataView.getUint32(offset, true) === ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE) {
      return offset;
    }
  }

  return -1;
};

const validateZipCentralDirectory = (zipBuffer) => {
  const dataView = new DataView(zipBuffer);
  const eocdOffset = findEndOfCentralDirectoryOffset(dataView);

  if (eocdOffset === -1) {
    throw new Error('ZIP end-of-central-directory record is missing.');
  }

  const entryCount = dataView.getUint16(eocdOffset + 10, true);
  const centralDirectorySize = dataView.getUint32(eocdOffset + 12, true);
  const centralDirectoryOffset = dataView.getUint32(eocdOffset + 16, true);

  if (entryCount === ZIP64_ENTRY_COUNT_SENTINEL || centralDirectorySize === ZIP64_SIZE_SENTINEL || centralDirectoryOffset === ZIP64_SIZE_SENTINEL) {
    throw new Error('ZIP64 archives are not supported.');
  }

  if (centralDirectoryOffset + centralDirectorySize > zipBuffer.byteLength) {
    throw new Error('ZIP central directory is out of bounds.');
  }

  let currentOffset = centralDirectoryOffset;
  let totalCompressedSize = 0;
  let totalUncompressedSize = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (currentOffset + 46 > zipBuffer.byteLength) {
      throw new Error('ZIP central directory entry is truncated.');
    }

    if (dataView.getUint32(currentOffset, true) !== ZIP_CENTRAL_DIRECTORY_SIGNATURE) {
      throw new Error('ZIP central directory entry signature is invalid.');
    }

    const compressedSize = dataView.getUint32(currentOffset + 20, true);
    const uncompressedSize = dataView.getUint32(currentOffset + 24, true);
    const fileNameLength = dataView.getUint16(currentOffset + 28, true);
    const extraFieldLength = dataView.getUint16(currentOffset + 30, true);
    const fileCommentLength = dataView.getUint16(currentOffset + 32, true);
    const localHeaderOffset = dataView.getUint32(currentOffset + 42, true);
    const nextOffset = currentOffset + 46 + fileNameLength + extraFieldLength + fileCommentLength;

    if (compressedSize === ZIP64_SIZE_SENTINEL || uncompressedSize === ZIP64_SIZE_SENTINEL || localHeaderOffset === ZIP64_SIZE_SENTINEL) {
      throw new Error('ZIP64 archive entries are not supported.');
    }

    if (nextOffset > centralDirectoryOffset + centralDirectorySize) {
      throw new Error('ZIP central directory entry exceeds the declared directory size.');
    }

    totalCompressedSize += compressedSize;
    totalUncompressedSize += uncompressedSize;
    if (totalUncompressedSize > MAX_TOTAL_UNCOMPRESSED_SIZE_BYTES) {
      throw new Error('ZIP archive expands beyond the allowed total extracted size.');
    }

    currentOffset = nextOffset;
  }

  return {
    entryCount,
    totalCompressedSize,
    totalUncompressedSize,
  };
};

const loadSafeZipArchive = async (zipFile) => {
  const zipBuffer = await zipFile.arrayBuffer();

  if (!hasSupportedZipSignature(zipBuffer)) {
    throw new Error('ZIP file signature is invalid.');
  }

  const archiveMetadata = validateZipCentralDirectory(zipBuffer);

  if (archiveMetadata.entryCount === 0) {
    throw new Error('ZIP archive is empty.');
  }

  if (archiveMetadata.entryCount > MAX_ZIP_ENTRY_COUNT) {
    throw new Error(`ZIP archive contains too many entries. Maximum allowed is ${MAX_ZIP_ENTRY_COUNT}.`);
  }

  if (archiveMetadata.totalCompressedSize > zipBuffer.byteLength) {
    throw new Error('ZIP archive compressed size metadata is invalid.');
  }

  if (archiveMetadata.totalUncompressedSize > MAX_TOTAL_UNCOMPRESSED_SIZE_BYTES) {
    throw new Error('ZIP archive expands beyond the allowed total extracted size.');
  }

  return JSZip.loadAsync(zipBuffer, {
    checkCRC32: true,
    createFolders: false,
  });
};

const resetZipWorkflowState = (dispatch, viewMode) => {
  dispatch({ type: actionTypes.RESET_STATE });
  dispatch({ type: actionTypes.SET_VIEW_MODE, payload: viewMode });
};

const collectSafePdfEntries = (zip) => {
  const pdfEntries = [];
  let totalUncompressedSize = 0;

  zip.forEach((relativePath, entry) => {
    if (entry.dir || relativePath.startsWith('__MACOSX')) {
      return;
    }

    if (!isSafeZipEntryPath(relativePath)) {
      throw new Error('ZIP contains an unsafe file path.');
    }

    if (!relativePath.toLowerCase().endsWith('.pdf')) {
      return;
    }

    const uncompressedSize = getEntryUncompressedSize(entry);
    if (uncompressedSize <= 0 || uncompressedSize > MAX_PDF_UNCOMPRESSED_SIZE_BYTES) {
      throw new Error('ZIP contains a PDF that exceeds the allowed extracted size.');
    }

    totalUncompressedSize += uncompressedSize;
    if (totalUncompressedSize > MAX_TOTAL_UNCOMPRESSED_SIZE_BYTES) {
      throw new Error('ZIP archive expands beyond the allowed total extracted size.');
    }

    pdfEntries.push(entry);
  });

  return pdfEntries;
};

const validatePdfEntryCount = (pdfEntries) => {
  if (pdfEntries.length === 0) {
    return 'No PDF files found in the ZIP archive';
  }

  if (pdfEntries.length > MAX_ZIP_PDF_COUNT) {
    return `ZIP contains ${pdfEntries.length} PDFs. Maximum allowed is ${MAX_ZIP_PDF_COUNT}.`;
  }

  return null;
};

const createZipFileState = async (entry) => {
  const blob = await entry.async('blob');
  const fileName = entry.name.split('/').pop();
  const file = new File([blob], fileName, { type: 'application/pdf' });
  const pdfUrl = URL.createObjectURL(file);

  console.log(`[ZIP] Extracted: ${fileName}, pdfUrl: ${pdfUrl}`);

  return {
    id: crypto.randomUUID(),
    name: fileName,
    file,
    pdfUrl,
    step: 0,
    progress: 0,
    trainingRecords: [],
    error: '',
    success: ''
  };
};

const createZipFileStates = async (pdfEntries) => Promise.all(pdfEntries.map(createZipFileState));

// Initial state
const initialState = {
  // OCR workflow state (single-file mode)
  step: 0,
  file: null,
  processing: false,
  progress: 0,
  trainingRecords: [],
  error: '',
  success: '',
  pdfUrl: null,
  
  // ZIP multi-file state
  isZipMode: false,
  files: [],           // [{ id, name, file, pdfUrl, step, progress, trainingRecords, error, success }]
  activeFileId: null,
  zipProcessing: false, // true while the sequential queue is running

  // Header toggle state  
  viewMode: 'ocr' // 'ocr' or 'database'
};

// Action types
const actionTypes = {
  SET_STEP: 'SET_STEP',
  SET_FILE: 'SET_FILE',
  SET_PROCESSING: 'SET_PROCESSING',
  SET_PROGRESS: 'SET_PROGRESS',
  SET_TRAINING_RECORDS: 'SET_TRAINING_RECORDS',
  SET_ERROR: 'SET_ERROR',
  SET_SUCCESS: 'SET_SUCCESS',
  SET_PDF_URL: 'SET_PDF_URL',
  SET_VIEW_MODE: 'SET_VIEW_MODE',
  RESET_STATE: 'RESET_STATE',
  // ZIP multi-file actions
  SET_ZIP_MODE: 'SET_ZIP_MODE',
  SET_FILES: 'SET_FILES',
  SET_ACTIVE_FILE_ID: 'SET_ACTIVE_FILE_ID',
  UPDATE_FILE_STATE: 'UPDATE_FILE_STATE',
  SET_ZIP_PROCESSING: 'SET_ZIP_PROCESSING',
};

// Reducer function
function appReducer(state, action) {
  switch (action.type) {
    case actionTypes.SET_STEP:
      return { ...state, step: action.payload };
    case actionTypes.SET_FILE:
      return { ...state, file: action.payload };
    case actionTypes.SET_PROCESSING:
      return { ...state, processing: action.payload };
    case actionTypes.SET_PROGRESS:
      return { ...state, progress: action.payload };
    case actionTypes.SET_TRAINING_RECORDS:
      return { ...state, trainingRecords: action.payload };
    case actionTypes.SET_ERROR:
      return { ...state, error: action.payload };
    case actionTypes.SET_SUCCESS:
      return { ...state, success: action.payload };
    case actionTypes.SET_PDF_URL:
      return { ...state, pdfUrl: action.payload };
    case actionTypes.SET_VIEW_MODE:
      return { ...state, viewMode: action.payload };
    case actionTypes.RESET_STATE:
      // Clean up PDF URL when resetting
      if (state.pdfUrl) {
        URL.revokeObjectURL(state.pdfUrl);
      }
      // Clean up all ZIP file blob URLs
      if (state.files && state.files.length > 0) {
        state.files.forEach(f => {
          if (f.pdfUrl) URL.revokeObjectURL(f.pdfUrl);
        });
      }
      return { 
        ...initialState,
        viewMode: state.viewMode // Preserve view mode
      };
    case actionTypes.SET_ZIP_MODE:
      return { ...state, isZipMode: action.payload };
    case actionTypes.SET_FILES:
      return { ...state, files: action.payload };
    case actionTypes.SET_ACTIVE_FILE_ID:
      return { ...state, activeFileId: action.payload };
    case actionTypes.UPDATE_FILE_STATE: {
      const { fileId, updates } = action.payload;
      return {
        ...state,
        files: state.files.map(f => f.id === fileId ? { ...f, ...updates } : f)
      };
    }
    case actionTypes.SET_ZIP_PROCESSING:
      return { ...state, zipProcessing: action.payload };
    default:
      return state;
  }
}

// Create context
const AppContext = createContext();

// Custom hook to use context
export const useAppContext = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useAppContext must be used within AppProvider');
  }
  return context;
};

// Context provider component
export const AppProvider = ({ children }) => {
  const [state, dispatch] = useReducer(appReducer, initialState);

  // Ref to hold latest files for async zip processing (avoids stale closures)
  const filesRef = useRef([]);
  filesRef.current = state.files;

  // Action creators
  const actions = {
    setStep: (step) => dispatch({ type: actionTypes.SET_STEP, payload: step }),
    setFile: (file) => dispatch({ type: actionTypes.SET_FILE, payload: file }),
    setProcessing: (processing) => dispatch({ type: actionTypes.SET_PROCESSING, payload: processing }),
    setProgress: (progress) => dispatch({ type: actionTypes.SET_PROGRESS, payload: progress }),
    setTrainingRecords: (records) => dispatch({ type: actionTypes.SET_TRAINING_RECORDS, payload: records }),
    setError: (error) => dispatch({ type: actionTypes.SET_ERROR, payload: error }),
    setSuccess: (success) => dispatch({ type: actionTypes.SET_SUCCESS, payload: success }),
    setPdfUrl: (url) => dispatch({ type: actionTypes.SET_PDF_URL, payload: url }),
    setViewMode: (mode) => dispatch({ type: actionTypes.SET_VIEW_MODE, payload: mode }),
    resetState: () => dispatch({ type: actionTypes.RESET_STATE }),
    
    // ZIP multi-file action creators
    setZipMode: (mode) => dispatch({ type: actionTypes.SET_ZIP_MODE, payload: mode }),
    setFiles: (files) => dispatch({ type: actionTypes.SET_FILES, payload: files }),
    setActiveFile: (id) => dispatch({ type: actionTypes.SET_ACTIVE_FILE_ID, payload: id }),
    updateFileState: (fileId, updates) => dispatch({ type: actionTypes.UPDATE_FILE_STATE, payload: { fileId, updates } }),
    setZipProcessing: (val) => dispatch({ type: actionTypes.SET_ZIP_PROCESSING, payload: val }),

    // Complex actions
    goToHome: () => {
      dispatch({ type: actionTypes.RESET_STATE });
    },

    processNewFile: (selectedFile) => {
      console.log('Processing new file:', selectedFile.name, 'Size:', selectedFile.size);
      
      // Clean up previous PDF URL
      if (state.pdfUrl) {
        URL.revokeObjectURL(state.pdfUrl);
      }
      // Clean up ZIP blob URLs if switching from zip mode
      if (state.files && state.files.length > 0) {
        state.files.forEach(f => { if (f.pdfUrl) URL.revokeObjectURL(f.pdfUrl); });
      }
      
      // Reset all state for new file except view mode
      dispatch({ type: actionTypes.SET_ERROR, payload: '' });
      dispatch({ type: actionTypes.SET_SUCCESS, payload: '' });
      dispatch({ type: actionTypes.SET_TRAINING_RECORDS, payload: [] });
      dispatch({ type: actionTypes.SET_PROGRESS, payload: 0 });
      dispatch({ type: actionTypes.SET_PROCESSING, payload: false });
      dispatch({ type: actionTypes.SET_STEP, payload: 0 });
      // Clear ZIP state
      dispatch({ type: actionTypes.SET_ZIP_MODE, payload: false });
      dispatch({ type: actionTypes.SET_FILES, payload: [] });
      dispatch({ type: actionTypes.SET_ACTIVE_FILE_ID, payload: null });
      dispatch({ type: actionTypes.SET_ZIP_PROCESSING, payload: false });
      
      // Create PDF URL for viewing
      const url = URL.createObjectURL(selectedFile);
      dispatch({ type: actionTypes.SET_PDF_URL, payload: url });
      
      // Set file
      dispatch({ type: actionTypes.SET_FILE, payload: selectedFile });
    },

    updateRecord: (index, updatedRecord) => {
      const newRecords = [...state.trainingRecords];
      newRecords[index] = updatedRecord;
      dispatch({ type: actionTypes.SET_TRAINING_RECORDS, payload: newRecords });
    },

    addNewRecord: () => {
      const newRecord = {
        date: '',
        training_type: '',
        trainee_name: '',
        iga: '',
        trb_members: '',
        total_flying_experience: '',
        total_experience_on_type: '',
        total_pic_experience: '',
        review_decision_trb: '',
        remarks_vp_pilots: ''
      };
      dispatch({ 
        type: actionTypes.SET_TRAINING_RECORDS, 
        payload: [...state.trainingRecords, newRecord] 
      });
    },

    removeRecord: (index) => {
      const newRecords = state.trainingRecords.filter((_, i) => i !== index);
      dispatch({ type: actionTypes.SET_TRAINING_RECORDS, payload: newRecords });
    },

    // ZIP file processing
    processZipFile: async (zipFile) => {
      console.log('Processing ZIP file:', zipFile.name, 'Size:', zipFile.size);

      const zipValidationError = validateZipUpload(zipFile);
      if (zipValidationError) {
        dispatch({ type: actionTypes.SET_ERROR, payload: zipValidationError });
        return;
      }
      
      // Reset state first
      resetZipWorkflowState(dispatch, state.viewMode);
      
      try {
        const zip = await loadSafeZipArchive(zipFile);
        const pdfEntries = collectSafePdfEntries(zip);
        const pdfEntryCountError = validatePdfEntryCount(pdfEntries);
        if (pdfEntryCountError) {
          dispatch({ type: actionTypes.SET_ERROR, payload: pdfEntryCountError });
          return;
        }
        
        const fileStates = await createZipFileStates(pdfEntries);
        
        dispatch({ type: actionTypes.SET_FILES, payload: fileStates });
        dispatch({ type: actionTypes.SET_ACTIVE_FILE_ID, payload: fileStates[0].id });
        dispatch({ type: actionTypes.SET_ZIP_MODE, payload: true });
        
        console.log(`Extracted ${fileStates.length} PDFs from ZIP`);
      } catch (err) {
        console.error('ZIP extraction error:', err);
        dispatch({ type: actionTypes.SET_ERROR, payload: 'Failed to extract ZIP file. Please ensure it is a valid ZIP archive.' });
      }
    }
  };

  // Start processing function
  const startProcessing = useCallback(async () => {
    if (!state.file) {
      console.error('No file selected for processing');
      actions.setError('No file selected. Please select a PDF file first.');
      return;
    }
    
    console.log('Starting to process file:', state.file.name, 'Size:', state.file.size);
    
    actions.setStep(1);
    actions.setProgress(0);
    actions.setProcessing(true);
    actions.setError('');
    actions.setSuccess('');

    const formData = new FormData();
    formData.append('file', state.file);

    try {
      console.log('Sending file to backend:', state.file.name);
      
      // Simulate progress while making the actual API call
      let currentProgress = 0;
      const progressInterval = setInterval(() => {
        currentProgress = Math.min(currentProgress + getSecureRandomFraction() * 15, 90);
        actions.setProgress(currentProgress);
      }, 300);

      const response = await axios.post(`${API_BASE_URL}/upload-pdf`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      clearInterval(progressInterval);
      actions.setProgress(100);

      console.log('Backend response:', response.data);

      if (response.data.success) {
        actions.setTrainingRecords(response.data.structured_data || []);
        
        // Small delay to show 100% completion
        setTimeout(() => {
          actions.setStep(2); // Move to review step
        }, 500);
      } else {
        actions.setError(response.data.error || 'Processing failed');
        actions.setStep(0); // Back to upload
      }
    } catch (err) {
      console.error('Upload error:', err);
      console.error('Error details:', err.response?.data);
      actions.setProgress(0);
      actions.setError(err.response?.data?.detail || 'Error processing file');
      actions.setStep(0); // Back to upload
    } finally {
      actions.setProcessing(false);
    }
  }, [state.file]);

  // Ref to allow cancelling the zip processing queue
  const zipCancelRef = useRef(false);

  // Start sequential ZIP processing — uses filesRef to avoid stale closure
  const startZipProcessing = useCallback(async () => {
    const filesToProcess = filesRef.current;
    if (!filesToProcess || filesToProcess.length === 0) {
      console.warn('[ZIP] No files to process');
      return;
    }
    
    console.log(`[ZIP] Starting sequential processing of ${filesToProcess.length} files`);
    zipCancelRef.current = false;
    dispatch({ type: actionTypes.SET_ZIP_PROCESSING, payload: true });
    
    for (let i = 0; i < filesToProcess.length; i++) {
      if (zipCancelRef.current) {
        console.log('[ZIP] Processing cancelled');
        break;
      }
      
      const fileState = filesToProcess[i];
      const fileId = fileState.id;
      
      // Set this file as processing (do NOT auto-switch active tab)
      dispatch({ type: actionTypes.UPDATE_FILE_STATE, payload: { fileId, updates: { step: 1, progress: 0, error: '', success: '' } } });

      const formData = new FormData();
      formData.append('file', fileState.file);

      try {
        console.log(`[ZIP] Processing file ${i + 1}/${filesToProcess.length}: ${fileState.name}`);
        
        let currentProgress = 0;
        const progressInterval = setInterval(() => {
          currentProgress = Math.min(currentProgress + getSecureRandomFraction() * 15, 90);
          dispatch({ type: actionTypes.UPDATE_FILE_STATE, payload: { fileId, updates: { progress: currentProgress } } });
        }, 800);

        const response = await axios.post(`${API_BASE_URL}/upload-pdf`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        
        clearInterval(progressInterval);
        dispatch({ type: actionTypes.UPDATE_FILE_STATE, payload: { fileId, updates: { progress: 100 } } });

        if (response.data.success) {
          await new Promise(r => setTimeout(r, 400));
          dispatch({ type: actionTypes.UPDATE_FILE_STATE, payload: { 
            fileId, 
            updates: { step: 2, trainingRecords: response.data.structured_data || [] } 
          }});
          console.log(`[ZIP] Completed: ${fileState.name}`);
        } else {
          dispatch({ type: actionTypes.UPDATE_FILE_STATE, payload: { 
            fileId, 
            updates: { step: 0, error: response.data.error || 'Processing failed' } 
          }});
        }
      } catch (err) {
        console.error(`[ZIP] Error processing ${fileState.name}:`, err);
        dispatch({ type: actionTypes.UPDATE_FILE_STATE, payload: { 
          fileId, 
          updates: { step: 0, progress: 0, error: err.response?.data?.detail || 'Error processing file' } 
        }});
      }
    }
    
    dispatch({ type: actionTypes.SET_ZIP_PROCESSING, payload: false });
  }, []); // no deps — reads from filesRef

  const value = {
    state,
    actions: {
      ...actions,
      startProcessing,
      startZipProcessing
    }
  };

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
};