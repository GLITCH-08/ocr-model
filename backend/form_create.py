import os
import json
import re
from typing import List, Dict, Any, Optional
from dotenv import load_dotenv
from openai import OpenAI

class FormExtractor:
    """
    Form extraction class that processes raw text from PDF extraction
    and uses GPT-4o-mini to extract structured training form data.
    """
    
    def __init__(self):
        """Initialize the form extractor with Azure OpenAI configurations"""
        # Load environment variables from .env file
        load_dotenv()
        
        # Azure OpenAI configuration for LLM processing
        self.llm = OpenAI(
            base_url=os.getenv("gpt_endpoint"),
            api_key=os.getenv("gpt_subscription_key")
        )
        self.deployment = os.getenv("gpt_deployment")
        
        # Validate required environment variables
        if not all([os.getenv("gpt_subscription_key"), os.getenv("gpt_api_version"), os.getenv("gpt_endpoint")]):
            raise ValueError("Missing required OpenAI environment variables. Please check your .env file.")
        
        # Context management for intelligent form processing
        self.context_buffer = ""  # Preserves incomplete records across chunks
        self.processed_records = []  # Stores completed records
        
        # Define form boundary patterns for intelligent chunking
        self.form_boundary_patterns = [
            r'\n##\s+TRAINING REVIEW BOARD FORM',
            r'\n.*InterGlobe Aviation.*Flight Operations',
            r'\n.*DGCA.*License/Type Rating',
            r'\n.*ATR.*FLIGHT CREW.*TRAINING',
            r'\n.*FLIGHT OPS TRAINING.*\n.*ATR'
        ]

    def reset_extraction_state(self):
        """
        Reset all state variables for clean processing of new documents.
        This should be called at the beginning of each new PDF processing request.
        """
        self.context_buffer = ""
        self.processed_records = []
        print("🔄 Reset FormExtractor state for new document processing")

    def chunk_document_intelligently(self, text: str, max_chunk_size: int = 8000) -> List[str]:
        """
        Chunk document at logical boundaries while respecting token limits.
        
        Args:
            text (str): Raw text from PDF extraction
            max_chunk_size (int): Maximum characters per chunk
            
        Returns:
            List of text chunks split at logical boundaries
        """
        chunks = []
        current_chunk = ""
        
        # Split into lines for processing
        lines = text.split('\n')
        
        for line in lines:
            # Check if adding this line would exceed chunk size
            if len(current_chunk + '\n' + line) > max_chunk_size and current_chunk:
                # Check if current line marks a form boundary
                is_boundary = any(re.search(pattern, '\n' + line, re.IGNORECASE) 
                                for pattern in self.form_boundary_patterns)
                
                if is_boundary or len(current_chunk) > max_chunk_size * 0.8:
                    # Save current chunk and start new one
                    chunks.append(current_chunk.strip())
                    current_chunk = line
                else:
                    current_chunk += '\n' + line
            else:
                current_chunk += '\n' + line if current_chunk else line
        
        # Add remaining chunk
        if current_chunk.strip():
            chunks.append(current_chunk.strip())
        
        print(f"📄 Split document into {len(chunks)} intelligent chunks")
        for i, chunk in enumerate(chunks):
            char_count = len(chunk)
            preview = chunk[:100].replace('\n', ' ')[:80] + "..." if len(chunk) > 100 else chunk.replace('\n', ' ')
            print(f"   Chunk {i+1}: {char_count} chars - {preview}")
        
        return chunks

    def extract_with_context_awareness(self, text: str, chunk_index: int = 0, is_final_chunk: bool = False) -> Dict[str, Any]:
        """
        Extract training records using LLM with context awareness for incomplete forms.
        
        Args:
            text (str): Text chunk to process (including any context buffer)
            chunk_index (int): Current chunk number for logging
            is_final_chunk (bool): Whether this is the final chunk
            
        Returns:
            Dictionary containing completed records and incomplete context
        """
        print(f"🤖 Processing chunk {chunk_index + 1} with context-aware LLM...")
        
        system_prompt = """You are an expert aviation training document parser specialized in identifying complete training forms.

Your task:
1. Identify COMPLETE training records in the provided text
2. Extract structured data ONLY for complete records
3. Identify any INCOMPLETE record at the end of the text
4. Preserve incomplete records for context continuation

A COMPLETE training record must have:
- Header with company name (InterGlobe Aviation, IndiGo, etc.)
- Training date and type clearly specified
- Trainee information (name, IGA number, etc.)
- Assessment/decision section (TRB decision, competency grading, etc.)
- Signatures or completion markers

Response format (JSON only, no explanations):
{
    "completed_records": [{"Date": "...", "Training Type": "...", "Trainee Name": "...", "IGA": "...", "TRB Members": "...", "Total Flying Experience": "...", "Total Experience on Type": "...", "Total PIC Experience": "...", "REVIEW AND DECISION BY TRB": "...", "Remarks by VP Pilots Training": "..."}],
    "incomplete_record_detected": true/false,
    "incomplete_context": "text of incomplete record if any"
}

If no complete records found, return empty array for completed_records.
If field data is missing, use empty string.
Return ONLY valid JSON."""

        context_info = ""
        if chunk_index > 0:
            context_info = f"\n\nPrevious context (incomplete record from last chunk):\n{self.context_buffer[:300]}..." if len(self.context_buffer) > 300 else f"\n\nPrevious context:\n{self.context_buffer}"

        user_prompt = f"""Analyze this aviation training document text (Chunk {chunk_index + 1}):
{context_info}

Current text to process:
{text}

Is this the final chunk: {is_final_chunk}

Extract all COMPLETE training records. If a record appears incomplete at the end (and this is not the final chunk), mark it as incomplete context."""

        try:
            response = self.llm.chat.completions.create(
                model=self.deployment,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt}
                ]
            )
            
            result_text = response.choices[0].message.content.strip()
            
            # Extract JSON from response
            json_start = result_text.find('{')
            json_end = result_text.rfind('}') + 1
            
            if json_start != -1 and json_end > json_start:
                json_str = result_text[json_start:json_end]
                result = json.loads(json_str)
                
                # Validate response structure
                if 'completed_records' not in result:
                    result['completed_records'] = []
                if 'incomplete_record_detected' not in result:
                    result['incomplete_record_detected'] = False
                if 'incomplete_context' not in result:
                    result['incomplete_context'] = ""
                
                print(f"✅ Processed chunk {chunk_index + 1}: {len(result['completed_records'])} complete records")
                if result['incomplete_record_detected']:
                    print(f"   ⏳ Incomplete record detected, preserving context")
                
                return result
            else:
                print(f"❌ No valid JSON found in LLM response for chunk {chunk_index + 1}")
                return {"completed_records": [], "incomplete_record_detected": False, "incomplete_context": ""}
                
        except json.JSONDecodeError as e:
            print(f"❌ JSON parsing error for chunk {chunk_index + 1}: {str(e)}")
            return {"completed_records": [], "incomplete_record_detected": False, "incomplete_context": ""}
        except Exception as e:
            print(f"❌ LLM processing error for chunk {chunk_index + 1}: {str(e)}")
            return {"completed_records": [], "incomplete_record_detected": False, "incomplete_context": ""}

    def extract_training_data_with_llm(self, text: str, section_id: int = 1) -> List[Dict[str, Any]]:
        """
        Extract structured training data from text using GPT-4o-mini.
        Updated to work with context-aware system while maintaining backward compatibility.
        
        Args:
            text (str): Text section to process
            section_id (int): Section identifier for logging
            
        Returns:
            List of extracted training records in JSON format
        """
        print(f"🤖 Processing section {section_id} with LLM (legacy method)...")
        
        system_msg = """You are an expert data extraction agent specialized in aviation training forms.
Extract structured training data from unstructured text into JSON format.
Ensure the JSON is properly formatted and valid.
Do not include any explanations, markdown formatting, or extra text - return ONLY the JSON array.
If data is missing for any field, use empty strings.
If multiple training entries exist in the text, extract all of them.
Pay attention to dates, names, IGA numbers, and training outcomes.

Return format: [{"Date": "...", "Training Type": "...", "Trainee Name": "...", "IGA": "...", "TRB Members": "...", "Total Flying Experience": "...", "Total Experience on Type": "...", "Total PIC Experience": "...", "REVIEW AND DECISION BY TRB": "...", "Remarks by VP Pilots Training": "..."}]"""

        user_prompt = f"""Extract structured training records from this text.

        Return ONLY a JSON array of objects with these exact fields:
        - Date
        - Training Type
        - Trainee Name
        - IGA
        - TRB Members
        - Total Flying Experience
        - Total Experience on Type
        - Total PIC Experience
        - REVIEW AND DECISION BY TRB
        - Remarks by VP Pilots Training

        Important notes:
        - Look for patterns like "Training Type", "IR/PPC", "Trainee Name", "IGA", etc.
        - Extract all training records found in the text
        - If a field is not found, use an empty string
        - Return valid JSON only

        Text:
        {text}
        """

        try:
            response = self.llm.chat.completions.create(
                model=self.deployment,
                messages=[
                    {"role": "system", "content": system_msg},
                    {"role": "user", "content": user_prompt}
                ],
                stream=False
            )
            
            result = response.choices[0].message.content.strip()
            
            # Clean up the response to extract JSON
            json_start = result.find('[')
            json_end = result.rfind(']')
            
            if json_start != -1 and json_end != -1:
                json_str = result[json_start:json_end+1]
            else:
                # Try to find single object
                json_start = result.find('{')
                json_end = result.rfind('}')
                if json_start != -1 and json_end != -1:
                    json_str = '[' + result[json_start:json_end+1] + ']'
                else:
                    print(f"⚠️  No valid JSON found in LLM response for section {section_id}")
                    return []
            
            # Parse JSON
            extracted_data = json.loads(json_str)
            
            # Ensure it's a list
            if isinstance(extracted_data, dict):
                extracted_data = [extracted_data]
            
            print(f"✅ Extracted {len(extracted_data)} training record(s) from section {section_id}")
            return extracted_data
            
        except json.JSONDecodeError as e:
            print(f"❌ JSON parsing error for section {section_id}: {str(e)}")
            print(f"📝 Raw response: {result[:200]}...")
            return []
        except Exception as e:
            print(f"❌ LLM processing error for section {section_id}: {str(e)}")
            return []
    
    def process_extracted_text_legacy(self, raw_text: str) -> Dict[str, Any]:
        """
        Legacy method using date-based splitting (kept as fallback).
        
        Args:
            raw_text (str): Raw text from PDF extraction
            
        Returns:
            Dictionary containing extraction results and metadata
        """
        print("🔄 Using legacy date-based extraction as fallback...")
        
        # Define legacy date patterns
        date_patterns = [
            r'\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}\b',
            r'\b\d{1,2}/\d{1,2}/\d{4}\b',
            r'\b\d{1,2}-\d{1,2}-\d{4}\b',
            r'\b\d{4}-\d{1,2}-\d{1,2}\b',
            r'Date:\s*\d{1,2}/\d{1,2}/\d{2,4}',
            r'Date\s*\|\s*\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}'
        ]
        
        # Split by dates (legacy method)
        combined_pattern = '|'.join(f'({pattern})' for pattern in date_patterns)
        sections = []
        date_matches = []
        
        for match in re.finditer(combined_pattern, raw_text, re.IGNORECASE):
            date_matches.append({
                'date': match.group(0).strip(),
                'start': match.start(),
                'end': match.end()
            })
        
        if not date_matches:
            sections = [{'section_id': 1, 'identified_date': 'Unknown', 'text': raw_text.strip()}]
        else:
            date_matches.sort(key=lambda x: x['start'])
            for i, date_match in enumerate(date_matches):
                start_pos = date_match['start']
                end_pos = date_matches[i + 1]['start'] if i + 1 < len(date_matches) else len(raw_text)
                section_text = raw_text[start_pos:end_pos].strip()
                
                if len(section_text) >= 50:
                    sections.append({
                        'section_id': len(sections) + 1,
                        'identified_date': date_match['date'],
                        'text': section_text
                    })
        
        # Process sections
        all_training_records = []
        for section in sections:
            records = self.extract_training_data_with_llm(section['text'], section['section_id'])
            if records:
                for record in records:
                    record['_metadata'] = {
                        'section_id': section['section_id'],
                        'identified_date': section['identified_date'],
                        'extraction_method': 'legacy_date_based'
                    }
                all_training_records.extend(records)
        
        return {
            'success': True,
            'total_sections': len(sections),
            'processed_sections': len(sections),
            'total_records': len(all_training_records),
            'training_records': all_training_records,
            'sections_info': sections,
            'extraction_method': 'legacy_fallback'
        }

    def process_document_chunks(self, text_chunks: List[str]) -> Dict[str, Any]:
        """
        Process document chunks while maintaining context for incomplete records.
        
        Args:
            text_chunks (List[str]): List of text chunks to process
            
        Returns:
            Dictionary containing extraction results and metadata
        """
        all_training_records = []
        processed_chunks = 0
        
        # Ensure context buffer is clean (should already be reset by extract_training_forms)
        self.context_buffer = ""
        
        for i, chunk in enumerate(text_chunks):
            # Combine current chunk with any incomplete context from previous chunk
            working_text = self.context_buffer + "\n" + chunk if self.context_buffer else chunk
            
            # Process with context awareness
            result = self.extract_with_context_awareness(
                working_text,
                chunk_index=i,
                is_final_chunk=(i == len(text_chunks) - 1)
            )
            
            # Extract completed records
            if result.get('completed_records'):
                # Add chunk metadata to each record
                for record in result['completed_records']:
                    record['_metadata'] = {
                        'chunk_id': i + 1,
                        'processing_method': 'context_aware_llm',
                        'text_length': len(working_text)
                    }
                
                all_training_records.extend(result['completed_records'])
                processed_chunks += 1
            
            # Update context buffer with incomplete record (if any)
            if result.get('incomplete_record_detected') and not (i == len(text_chunks) - 1):
                self.context_buffer = result.get('incomplete_context', '')
            else:
                # Final chunk or no incomplete record, process any remaining context
                if i == len(text_chunks) - 1 and result.get('incomplete_context'):
                    # Try to extract from incomplete context on final chunk
                    final_result = self.extract_with_context_awareness(
                        result['incomplete_context'],
                        chunk_index=i,
                        is_final_chunk=True
                    )
                    if final_result.get('completed_records'):
                        for record in final_result['completed_records']:
                            record['_metadata'] = {
                                'chunk_id': i + 1,
                                'processing_method': 'final_context_extraction', 
                                'text_length': len(result['incomplete_context'])
                            }
                        all_training_records.extend(final_result['completed_records'])
                
                self.context_buffer = ""
        
        return {
            'success': True,
            'total_chunks': len(text_chunks),
            'processed_chunks': processed_chunks,
            'total_records': len(all_training_records),
            'training_records': all_training_records,
            'chunks_info': [
                {
                    'chunk_id': i + 1,
                    'text_length': len(chunk)
                }
                for i, chunk in enumerate(text_chunks)
            ]
        }
    
    def process_extracted_text(self, raw_text: str) -> Dict[str, Any]:
        """
        Main method to process raw text and extract structured training data.
        Uses intelligent chunking and context-aware LLM processing.
        
        Args:
            raw_text (str): Raw text from PDF extraction
            
        Returns:
            Dictionary containing extraction results and metadata (frontend compatible)
        """
        print("🚀 Starting context-aware form data extraction from raw text...")
        print("=" * 50)
        
        try:
            # Step 1: Intelligent document chunking
            print("📄 Creating intelligent document chunks...")
            text_chunks = self.chunk_document_intelligently(raw_text)
            
            if not text_chunks:
                return {
                    'success': False,
                    'error': 'No valid text chunks created',
                    'total_records': 0
                }
            
            # Step 2: Process chunks with context awareness
            print(f"\n🤖 Processing {len(text_chunks)} chunks with context-aware LLM...")
            result = self.process_document_chunks(text_chunks)
            
            if not result['success']:
                return result
            
            # Step 3: Return results in frontend-compatible format
            print(f"\n📊 Context-Aware Extraction Summary:")
            print(f"   Document chunks: {result['total_chunks']}")
            print(f"   Processed chunks: {result['processed_chunks']}")
            print(f"   Total training records: {result['total_records']}")
            
            # Map to frontend-expected format
            return {
                'success': True,
                'total_sections': result['total_chunks'],  # Frontend expects 'sections'
                'processed_sections': result['processed_chunks'],
                'total_records': result['total_records'],
                'training_records': result['training_records'],
                'sections_info': result['chunks_info']  # Provide chunk info as section info
            }
            
        except Exception as e:
            print(f"❌ Error in context-aware extraction: {str(e)}")
            return {
                'success': False,
                'error': f"Context-aware extraction error: {str(e)}",
                'total_records': 0
            }

    def extract_training_forms(self, text: str, use_legacy: bool = False) -> Dict[str, Any]:
        """
        Primary interface method for extracting training forms.
        This is the main method to call from FastAPI app.
        
        Args:
            text (str): Raw text from PDF extraction
            use_legacy (bool): Whether to use legacy date-based extraction
            
        Returns:
            Dictionary containing extracted training records and metadata
        """
        # Reset state for new document processing
        self.reset_extraction_state()
        
        try:
            if use_legacy:
                print("🔄 Using legacy extraction method...")
                return self.process_extracted_text_legacy(text)
            else:
                # Try context-aware extraction first
                result = self.process_extracted_text(text)
                
                # If context-aware fails or returns no records, fallback to legacy
                if not result.get('success') or result.get('total_records', 0) == 0:
                    print("⚠️ Context-aware extraction failed or returned no records. Falling back to legacy method...")
                    return self.process_extracted_text_legacy(text)
                
                return result
                
        except Exception as e:
            print(f"❌ Error in extract_training_forms: {str(e)}")
            print("⚠️ Attempting legacy fallback...")
            
            try:
                return self.process_extracted_text_legacy(text)
            except Exception as legacy_error:
                return {
                    'success': False,
                    'error': f"Both extraction methods failed. Context-aware: {str(e)}, Legacy: {str(legacy_error)}",
                    'total_records': 0
                }

    def validate_extracted_data(self, training_records: List[Dict[str, Any]]) -> Dict[str, Any]:
        """
        Validate extracted training data for completeness and quality.
        
        Args:
            training_records (List[Dict]): List of extracted training records
            
        Returns:
            Dictionary containing validation results
        """
        if not training_records:
            return {
                'is_valid': False,
                'validation_errors': ['No training records found'],
                'completeness_score': 0.0
            }
        
        required_fields = [
            'Date', 'Training Type', 'Trainee Name', 'IGA',
            'TRB Members', 'Total Flying Experience', 'Total Experience on Type',
            'Total PIC Experience', 'REVIEW AND DECISION BY TRB', 'Remarks by VP Pilots Training'
        ]
        
        validation_results = []
        total_fields = len(required_fields) * len(training_records)
        filled_fields = 0
        
        for i, record in enumerate(training_records):
            record_issues = []
            
            for field in required_fields:
                if field not in record:
                    record_issues.append(f"Missing field: {field}")
                elif not record[field] or record[field].strip() == "":
                    record_issues.append(f"Empty field: {field}")
                else:
                    filled_fields += 1
            
            if record_issues:
                validation_results.append({
                    'record_index': i + 1,
                    'issues': record_issues
                })
        
        completeness_score = filled_fields / total_fields if total_fields > 0 else 0.0
        
        return {
            'is_valid': len(validation_results) == 0,
            'validation_errors': validation_results,
            'completeness_score': round(completeness_score, 2),
            'total_records': len(training_records),
            'total_fields': total_fields,
            'filled_fields': filled_fields
        }

    def get_extraction_stats(self) -> Dict[str, Any]:
        """
        Get current extraction configuration and capabilities.
        
        Returns:
            Dictionary containing current configuration
        """
        return {
            'llm_endpoint': os.getenv('gpt_endpoint'),
            'llm_deployment': self.deployment,
            'extraction_methods': [
                'Context-Aware LLM Processing (Primary)',
                'Legacy Date-Based Processing (Fallback)'
            ],
            'supported_features': [
                'Intelligent document chunking',
                'Context preservation across chunks',
                'Form boundary detection',
                'Incomplete record handling',
                'Automatic fallback to legacy method'
            ],
            'form_boundary_patterns': [
                'TRAINING REVIEW BOARD FORM',
                'InterGlobe Aviation Flight Operations',
                'DGCA License/Type Rating',
                'ATR FLIGHT CREW TRAINING',
                'FLIGHT OPS TRAINING'
            ],
            'extraction_fields': [
                'Date', 'Training Type', 'Trainee Name', 'IGA',
                'TRB Members', 'Total Flying Experience', 'Total Experience on Type',
                'Total PIC Experience', 'REVIEW AND DECISION BY TRB', 'Remarks by VP Pilots Training'
            ],
            'configured': bool(self.llm),
            'context_buffer_enabled': hasattr(self, 'context_buffer'),
            'max_chunk_size': 8000,
            'processing_temperature': 0.1
        }
