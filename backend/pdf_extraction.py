import os
import base64
import json
import tempfile
import re
import time
from urllib.parse import urlparse
from typing import List, Dict, Any, Optional
import PyPDF2
import requests
from dotenv import load_dotenv

# Constants for Mistral Document AI limits
MAX_FILE_SIZE_MB = 30
MAX_PAGES_SINGLE_REQUEST = 25  # Conservative limit (actual is 30)
MAX_PAGES_WITH_ANNOTATION = 8
MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024
DEFAULT_CONNECT_TIMEOUT_SECONDS = 15
DEFAULT_READ_TIMEOUT_SECONDS = 180
DEFAULT_RETRY_COUNT = 3
DEFAULT_RETRY_BACKOFF_SECONDS = 5


def _get_env_int(name: str, default: int) -> int:
    value = os.getenv(name)
    if not value:
        return default

    try:
        return int(value)
    except ValueError:
        print(f"⚠️ Invalid integer for {name}: {value}. Using default {default}.")
        return default


def _get_env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default

    return value.strip().lower() in {"1", "true", "yes", "on"}

class PDFExtractor:
    """
    PDF extraction class that processes PDFs using Mistral AI Document AI service.
    Intelligently decides whether to process PDFs directly or split them into chunks
    based on predefined constraints.
    """
    
    def __init__(self):
        """Initialize the PDF extractor with Azure AI configurations"""
        # Load environment variables from .env file
        load_dotenv()
        
        # Mistral Document AI configuration
        self.endpoint = os.getenv("endpoint")
        self.model_name = os.getenv("model_name")
        self.deployment = os.getenv("deployment")
        self.subscription_key = os.getenv("subscription_key")
        self.connect_timeout_seconds = _get_env_int(
            "mistral_connect_timeout_seconds",
            DEFAULT_CONNECT_TIMEOUT_SECONDS,
        )
        self.read_timeout_seconds = _get_env_int(
            "mistral_read_timeout_seconds",
            DEFAULT_READ_TIMEOUT_SECONDS,
        )
        self.retry_count = max(
            1,
            _get_env_int("mistral_retry_count", DEFAULT_RETRY_COUNT),
        )
        self.retry_backoff_seconds = max(
            0,
            _get_env_int("mistral_retry_backoff_seconds", DEFAULT_RETRY_BACKOFF_SECONDS),
        )
        self.include_image_base64 = _get_env_bool(
            "mistral_include_image_base64",
            False,
        )
        
        # Validate required environment variables
        missing_vars = [
            name for name, value in {
                "endpoint": self.endpoint,
                "model_name": self.model_name,
                "subscription_key": self.subscription_key,
            }.items() if not value
        ]
        if missing_vars:
            raise ValueError(
                "Missing required Mistral AI environment variables: "
                + ", ".join(missing_vars)
            )

    # ==================== PDF ANALYSIS METHODS ====================
    
    def analyze_pdf(self, file_path: str) -> Dict[str, Any]:
        """
        Analyze PDF file for size, page count, and processing requirements.
        
        Args:
            file_path (str): Path to the PDF file
            
        Returns:
            Dict containing analysis results and processing strategy
        """
        try:
            # Get file size
            file_size = os.path.getsize(file_path)
            file_size_mb = file_size / (1024 * 1024)
            
            # Get page count
            with open(file_path, 'rb') as file:
                pdf_reader = PyPDF2.PdfReader(file)
                page_count = len(pdf_reader.pages)
            
            # Determine processing strategy
            can_process = file_size <= MAX_FILE_SIZE_BYTES
            needs_splitting = page_count > MAX_PAGES_SINGLE_REQUEST
            can_use_annotations = page_count <= MAX_PAGES_WITH_ANNOTATION
            
            return {
                'file_path': file_path,
                'file_name': os.path.basename(file_path),
                'file_size_bytes': file_size,
                'file_size_mb': round(file_size_mb, 2),
                'page_count': page_count,
                'can_process': can_process,
                'needs_splitting': needs_splitting,
                'can_use_annotations': can_use_annotations,
                'estimated_chunks': max(1, (page_count + MAX_PAGES_SINGLE_REQUEST - 1) // MAX_PAGES_SINGLE_REQUEST)
            }
            
        except Exception as e:
            return {
                'file_path': file_path,
                'file_name': os.path.basename(file_path),
                'error': f"Error analyzing PDF: {str(e)}",
                'can_process': False
            }

    # ==================== PDF SPLITTING METHODS ====================
    
    def split_pdf(self, file_path: str, max_pages_per_chunk: int = MAX_PAGES_SINGLE_REQUEST) -> List[str]:
        """
        Split PDF into smaller chunks based on page count.
        
        Args:
            file_path (str): Path to the PDF file
            max_pages_per_chunk (int): Maximum pages per chunk
            
        Returns:
            List of paths to chunk files
        """
        chunks = []
        
        try:
            with open(file_path, 'rb') as file:
                pdf_reader = PyPDF2.PdfReader(file)
                total_pages = len(pdf_reader.pages)
                
                # Create temporary directory for chunks
                temp_dir = tempfile.mkdtemp(prefix='pdf_chunks_')
                
                chunk_num = 1
                start_page = 0
                
                while start_page < total_pages:
                    end_page = min(start_page + max_pages_per_chunk, total_pages)
                    
                    # Create new PDF writer for this chunk
                    pdf_writer = PyPDF2.PdfWriter()
                    
                    # Add pages to this chunk
                    for page_num in range(start_page, end_page):
                        pdf_writer.add_page(pdf_reader.pages[page_num])
                    
                    # Save chunk to temporary file
                    base_name = os.path.splitext(os.path.basename(file_path))[0]
                    chunk_filename = f"{base_name}_chunk_{chunk_num}_pages_{start_page+1}-{end_page}.pdf"
                    chunk_path = os.path.join(temp_dir, chunk_filename)
                    
                    with open(chunk_path, 'wb') as output_file:
                        pdf_writer.write(output_file)
                    
                    chunks.append(chunk_path)
                    print(f"  ✓ Created chunk {chunk_num}: Pages {start_page+1}-{end_page}")
                    
                    start_page = end_page
                    chunk_num += 1
                    
        except Exception as e:
            print(f"❌ Error splitting PDF: {str(e)}")
            return []
        
        return chunks

    def cleanup_chunks(self, chunk_paths: List[str]):
        """
        Clean up temporary chunk files.
        
        Args:
            chunk_paths (List[str]): List of chunk file paths to clean up
        """
        for chunk_path in chunk_paths:
            try:
                os.remove(chunk_path)
                # Also try to remove the temporary directory if it's empty
                temp_dir = os.path.dirname(chunk_path)
                try:
                    os.rmdir(temp_dir)
                except OSError:
                    pass  # Directory not empty or other error
            except Exception as e:
                print(f"⚠️  Warning: Could not clean up chunk file {chunk_path}: {str(e)}")

    # ==================== MISTRAL AI INTEGRATION METHODS ====================
    
    def encode_pdf_to_base64(self, file_path: str) -> str:
        """
        Encode PDF file to base64 string.
        
        Args:
            file_path (str): Path to the PDF file
            
        Returns:
            Base64 encoded string of the PDF
        """
        try:
            with open(file_path, "rb") as pdf_file:
                encoded_pdf = base64.b64encode(pdf_file.read()).decode('utf-8')
            return encoded_pdf
        except Exception as e:
            raise Exception(f"Error encoding PDF file {file_path}: {str(e)}")

    def extract_text_from_pdf(self, file_path: str, chunk_info: str = "") -> Dict[str, Any]:
        """
        Extract text from PDF using Azure Mistral Document AI.
        
        Args:
            file_path (str): Path to the PDF file
            chunk_info (str): Optional chunk information for logging
            
        Returns:
            Dictionary containing extraction results
        """
        display_name = f"{os.path.basename(file_path)}{chunk_info}"
        print(f"🔍 Processing: {display_name}")
        
        try:
            # Encode PDF to base64
            encoded_pdf = self.encode_pdf_to_base64(file_path)
            
            # Prepare the request payload using the correct Document AI format
            payload = {
                "model": self.model_name,
                "document": {
                    "type": "document_url",
                    "document_url": f"data:application/pdf;base64,{encoded_pdf}"
                },
                "include_image_base64": self.include_image_base64
            }

            headers = {
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {self.subscription_key}',
                'User-Agent': 'OCR-PDF-Reader/1.0'
            }
            endpoint_host = urlparse(self.endpoint).netloc or self.endpoint

            for attempt in range(1, self.retry_count + 1):
                try:
                    response = requests.post(
                        self.endpoint,
                        json=payload,
                        headers=headers,
                        timeout=(self.connect_timeout_seconds, self.read_timeout_seconds),
                    )
                    response.raise_for_status()
                    result = response.json()

                    # Extract text from the Document AI response format
                    extracted_text = ""
                    if 'pages' in result and result['pages']:
                        page_texts = []
                        for page in result['pages']:
                            if 'markdown' in page:
                                page_texts.append(f"--- Page {page.get('index', 0) + 1} ---\n{page['markdown']}")
                        extracted_text = "\n\n".join(page_texts)

                    if not extracted_text:
                        extracted_text = "No text could be extracted from the PDF."

                    return {
                        'success': True,
                        'file_name': os.path.basename(file_path),
                        'chunk_info': chunk_info,
                        'extracted_text': extracted_text,
                        'text_length': len(extracted_text),
                        'pages_processed': result.get('usage_info', {}).get('pages_processed', 0)
                    }

                except requests.Timeout:
                    if attempt == self.retry_count:
                        return {
                            'success': False,
                            'file_name': os.path.basename(file_path),
                            'chunk_info': chunk_info,
                            'error': (
                                "Timed out while calling Mistral Document AI at "
                                f"{endpoint_host}. connect_timeout={self.connect_timeout_seconds}s, "
                                f"read_timeout={self.read_timeout_seconds}s. "
                                "If this only fails in App Service, verify outbound access, firewall/private endpoint rules, "
                                "and whether the service needs a longer read timeout."
                            )
                        }
                    print(
                        f"⚠️ Timeout from Mistral Document AI (attempt {attempt}/{self.retry_count}). Retrying in "
                        f"{self.retry_backoff_seconds}s..."
                    )
                    time.sleep(self.retry_backoff_seconds)

                except requests.HTTPError as e:
                    status_code = e.response.status_code if e.response is not None else None
                    error_response = e.response.text if e.response is not None else 'No error details'
                    should_retry = status_code == 429 or (status_code is not None and 500 <= status_code < 600)

                    if should_retry and attempt < self.retry_count:
                        print(
                            f"⚠️ HTTP {status_code} from Mistral Document AI (attempt {attempt}/{self.retry_count}). "
                            f"Retrying in {self.retry_backoff_seconds}s..."
                        )
                        time.sleep(self.retry_backoff_seconds)
                        continue

                    return {
                        'success': False,
                        'file_name': os.path.basename(file_path),
                        'chunk_info': chunk_info,
                        'error': f"HTTP Error {status_code or 'unknown'}: {error_response}"
                    }

                except requests.ConnectionError as e:
                    return {
                        'success': False,
                        'file_name': os.path.basename(file_path),
                        'chunk_info': chunk_info,
                        'error': (
                            "Could not connect to Mistral Document AI at "
                            f"{endpoint_host}: {str(e)}. "
                            "Check the endpoint URL, DNS resolution, and any App Service networking restrictions."
                        )
                    }

                except requests.RequestException as e:
                    return {
                        'success': False,
                        'file_name': os.path.basename(file_path),
                        'chunk_info': chunk_info,
                        'error': f"Error processing PDF request: {str(e)}"
                    }

        except Exception as e:
            return {
                'success': False,
                'file_name': os.path.basename(file_path),
                'chunk_info': chunk_info,
                'error': f"Error processing PDF: {str(e)}"
            }

    # ==================== MAIN PROCESSING METHODS ====================
    
    def process_single_pdf(self, pdf_analysis: Dict[str, Any]) -> Dict[str, Any]:
        """
        Process a single PDF and return extraction result.
        
        Args:
            pdf_analysis (Dict): Analysis results from analyze_pdf()
            
        Returns:
            Dictionary containing success state, extracted text, and error details
        """
        if not pdf_analysis['can_process']:
            if 'error' in pdf_analysis:
                print(f"❌ Cannot analyze: {pdf_analysis['file_name']} - {pdf_analysis['error']}")
                return {
                    'success': False,
                    'error': pdf_analysis['error']
                }
            else:
                print(f"❌ Cannot process: {pdf_analysis['file_name']} - File too large ({pdf_analysis['file_size_mb']}MB > {MAX_FILE_SIZE_MB}MB)")
                return {
                    'success': False,
                    'error': f"File too large ({pdf_analysis['file_size_mb']}MB > {MAX_FILE_SIZE_MB}MB)"
                }
        
        print(f"\n📊 PDF Analysis: {pdf_analysis['file_name']}")
        print(f"   📏 Size: {pdf_analysis['file_size_mb']}MB")
        print(f"   📄 Pages: {pdf_analysis['page_count']}")
        print(f"   ✂️  Splitting needed: {'Yes' if pdf_analysis['needs_splitting'] else 'No'}")
        print(f"   📦 Estimated chunks: {pdf_analysis['estimated_chunks']}")
        
        combined_text = ""
        
        if not pdf_analysis['needs_splitting']:
            # Process entire PDF directly
            print("🚀 Processing entire PDF...")
            result = self.extract_text_from_pdf(pdf_analysis['file_path'])
            if result['success']:
                combined_text = result['extracted_text']
                print(f"✅ Successfully extracted {len(combined_text)} characters")
            else:
                print(f"❌ Failed to process PDF: {result['error']}")
                return {
                    'success': False,
                    'error': result['error']
                }
                
        else:
            # Split PDF and process chunks
            print(f"\n📄 Splitting PDF into {pdf_analysis['estimated_chunks']} chunks...")
            chunks = self.split_pdf(pdf_analysis['file_path'])
            
            if not chunks:
                print("❌ Failed to split PDF into chunks")
                return {
                    'success': False,
                    'error': 'Failed to split PDF into chunks'
                }
            
            # Process each chunk
            chunk_texts = []
            total_chunks = len(chunks)
            successful_chunks = 0
            chunk_errors = []
            
            for i, chunk_path in enumerate(chunks, 1):
                chunk_info = f" (Chunk {i}/{total_chunks})"
                print(f"\n⏳ Processing chunk {i}/{total_chunks}...")
                
                result = self.extract_text_from_pdf(chunk_path, chunk_info)
                
                if result['success']:
                    successful_chunks += 1
                    chunk_texts.append(result['extracted_text'])
                    print(f"✅ Chunk {i} processed successfully")
                else:
                    chunk_errors.append(f"Chunk {i}: {result['error']}")
                    print(f"❌ Failed to process chunk {i}: {result['error']}")
            
            # Clean up temporary chunk files
            self.cleanup_chunks(chunks)
            
            print(f"\n📋 Processing Summary: {successful_chunks}/{total_chunks} chunks successful")
            
            if chunk_texts:
                combined_text = "\n\n".join(chunk_texts)
                print(f"✅ Combined text length: {len(combined_text)} characters")
            else:
                print("❌ No successful chunks to combine")
                return {
                    'success': False,
                    'error': "; ".join(chunk_errors) if chunk_errors else 'No successful chunks to combine'
                }

        return {
            'success': True,
            'extracted_text': combined_text
        }

    def extract_pdf_text(self, file_path: str) -> Dict[str, Any]:
        """
        Main method to extract text from a PDF file.
        This is the primary interface method for the FastAPI app.
        
        Args:
            file_path (str): Path to the PDF file
            
        Returns:
            Dictionary containing extraction results and metadata
        """
        print("🚀 Starting PDF text extraction...")
        print("=" * 50)
        
        try:
            # Step 1: Analyze PDF
            print(f"📁 Analyzing: {os.path.basename(file_path)}")
            analysis = self.analyze_pdf(file_path)
            
            if 'error' in analysis:
                return {
                    'success': False,
                    'error': analysis['error'],
                    'file_name': analysis['file_name']
                }
            
            # Step 2: Extract text from PDF
            print(f"\n🔍 Extracting text from PDF...")
            extraction_result = self.process_single_pdf(analysis)
            
            if not extraction_result['success']:
                return {
                    'success': False,
                    'error': extraction_result['error'],
                    'file_name': analysis['file_name']
                }

            extracted_text = extraction_result['extracted_text']
            
            # Step 3: Return results
            return {
                'success': True,
                'file_name': analysis['file_name'],
                'extracted_text': extracted_text,
                'text_length': len(extracted_text),
                'file_size_mb': analysis['file_size_mb'],
                'page_count': analysis['page_count'],
                'chunks_used': analysis['estimated_chunks'] if analysis['needs_splitting'] else 1,
                'processing_method': 'chunked' if analysis['needs_splitting'] else 'direct'
            }
            
        except Exception as e:
            return {
                'success': False,
                'error': f"Unexpected error during PDF extraction: {str(e)}",
                'file_name': os.path.basename(file_path)
            }

    # ==================== UTILITY METHODS ====================
    
    def split_by_pages(self, md_text: str) -> List[Dict[str, Any]]:
        """
        Split markdown text by page markers.
        Useful for downstream LLM processing.
        
        Args:
            md_text (str): Markdown text with page markers
            
        Returns:
            List of dictionaries containing page data
        """
        pattern = r"--- Page (\d+) ---"
        parts = re.split(pattern, md_text)

        pages = []
        for i in range(1, len(parts), 2):
            page_no = int(parts[i])
            text = parts[i + 1].strip()
            pages.append({
                "page_no": page_no, 
                "text": text,
                "text_length": len(text)
            })

        return pages

    def get_extraction_stats(self) -> Dict[str, Any]:
        """
        Get current extraction configuration and limits.
        
        Returns:
            Dictionary containing current limits and configuration
        """
        return {
            'max_file_size_mb': MAX_FILE_SIZE_MB,
            'max_pages_single_request': MAX_PAGES_SINGLE_REQUEST,
            'max_pages_with_annotation': MAX_PAGES_WITH_ANNOTATION,
            'endpoint': self.endpoint,
            'model_name': self.model_name,
            'configured': bool(self.endpoint and self.subscription_key),
            'connect_timeout_seconds': self.connect_timeout_seconds,
            'read_timeout_seconds': self.read_timeout_seconds,
            'retry_count': self.retry_count,
            'include_image_base64': self.include_image_base64,
        }
