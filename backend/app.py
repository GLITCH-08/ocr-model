import os
import tempfile
from typing import List, Dict, Any
from datetime import datetime
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from pymongo import MongoClient
import uvicorn
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

# Import our custom extraction classes
from backend.pdf_extraction import PDFExtractor
from backend.form_create import FormExtractor

# Initialize FastAPI app
app = FastAPI(
    title="PDF Training Form Extractor API",
    description="Extract structured training form data from PDF files using Mistral AI and GPT-4o-mini"
)

# Add CORS middleware for frontend integration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Configure this for production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize extractors
pdf_extractor = PDFExtractor()
form_extractor = FormExtractor()

# Pydantic models for request/response
class TextExtractionRequest(BaseModel):
    text: str

class PDFExtractionResponse(BaseModel):
    success: bool
    file_name: str
    extracted_text: str
    text_length: int
    file_size_mb: float
    page_count: int
    chunks_used: int
    processing_method: str

class FormExtractionResponse(BaseModel):
    success: bool
    total_sections: int
    processed_sections: int
    total_records: int
    training_records: List[Dict[str, Any]]

class CompleteProcessingResponse(BaseModel):
    success: bool
    file_name: str
    pdf_extraction: Dict[str, Any]
    form_extraction: Dict[str, Any]
    final_training_records: List[Dict[str, Any]]
    processing_summary: Dict[str, Any]

class DatabaseUploadRequest(BaseModel):
    training_records: List[Dict[str, Any]]

class DatabaseUploadResponse(BaseModel):
    success: bool
    message: str
    records_added: int
    epr_records: List[str]

class TrainingRecordsResponse(BaseModel):
    success: bool
    message: str
    records: List[Dict[str, Any]]
    total_count: int

# MongoDB connection setup
def get_mongodb_client():
    """Get MongoDB client using environment variables"""
    mongodb_uri = os.getenv('mongodb_uri')
    if not mongodb_uri:
        raise HTTPException(status_code=500, detail="MongoDB URI not configured")
    
    try:
        client = MongoClient(mongodb_uri)
        return client
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"MongoDB connection failed: {str(e)}")

def format_training_data_for_mongo(training_records: List[Dict[str, Any]]) -> Dict[str, Dict]:
    """
    Transform training records into MongoDB format grouped by EPR
    
    MongoDB Structure:
    {
    "EPR": "12345",
    "training_dates": [
        {
        "date": "2 10 2026",
        "details": {
            "training_type": "...",
            "trainee_name": "...",
            "trb_members": "...",
            "total_flying_experience": "...",
            "total_experience_on_type": "...",
            "total_pic_experience": "...",
            "review_decision_trb": "...",
            "remarks_vp_pilots": "..."
        }
        }
    ],
    "timestamp": "2026-03-27T10:30:00"
    }
    """
    epr_groups = {}
    
    for record in training_records:
        epr = record.get('iga', '').strip()  # Still reading from 'iga' field for backward compatibility
        if not epr:
            continue  # Skip records without EPR
            
        # Create unique key for this EPR
        epr_key = f"EPR_{epr}"
        
        # Initialize EPR group if not exists
        if epr_key not in epr_groups:
            epr_groups[epr_key] = {
                "EPR": epr,
                "training_dates": []
            }
        
        # Add this training record to the EPR group
        training_date_record = {
            "date": record.get('date', ''),
            "details": {
                "training_type": record.get('training_type', ''),
                "trainee_name": record.get('trainee_name', ''),
                "trb_members": record.get('trb_members', ''),
                "total_flying_experience": record.get('total_flying_experience', ''),
                "total_experience_on_type": record.get('total_experience_on_type', ''),
                "total_pic_experience": record.get('total_pic_experience', ''),
                "review_decision_trb": record.get('review_decision_trb', ''),
                "remarks_vp_pilots": record.get('remarks_vp_pilots', '')
            }
        }
        
        epr_groups[epr_key]["training_dates"].append(training_date_record)
    
    return epr_groups

# Health check endpoint
@app.get("/health")
async def health_check():
    """Health check endpoint to verify API is running"""
    return {
        "status": "healthy",
        "message": "PDF Training Form Extractor API is running",
        "version": "1.0.0"
    }

@app.post("/pdf-extraction")
async def pdf_extraction(file: UploadFile = File(...)):
    """
    Phase 1 only: Extract raw text from a PDF using Mistral Document AI.
    Returns the extracted markdown text and metadata without any field extraction.
    """
    if not file.filename.lower().endswith('.pdf'):
        raise HTTPException(status_code=400, detail="File must be a PDF")

    temp_file_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix='.pdf') as tmp:
            content = await file.read()
            tmp.write(content)
            temp_file_path = tmp.name

        print(f"🚀 PDF extraction only for: {file.filename}")
        pdf_result = pdf_extractor.extract_pdf_text(temp_file_path)
        os.unlink(temp_file_path)
        temp_file_path = None

        if not pdf_result['success']:
            raise HTTPException(status_code=400, detail=f"PDF extraction failed: {pdf_result.get('error', 'Unknown error')}")

        return JSONResponse({
            "success": True,
            "file_name": file.filename,
            "extracted_text": pdf_result['extracted_text'],
            "text_length": pdf_result['text_length'],
            "file_size_mb": pdf_result['file_size_mb'],
            "page_count": pdf_result['page_count'],
            "chunks_used": pdf_result.get('chunks_used', 1),
            "processing_method": pdf_result['processing_method'],
        })

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"PDF extraction failed: {str(e)}")
    finally:
        if temp_file_path and os.path.exists(temp_file_path):
            try:
                os.unlink(temp_file_path)
            except Exception:
                pass


class FieldExtractionRequest(BaseModel):
    text: str


@app.post("/field-extraction")
async def field_extraction(request: FieldExtractionRequest):
    """
    Phase 2 only: Extract structured training form fields from previously extracted markdown text.
    Accepts the raw text returned by /pdf-extraction and returns structured training records.
    """
    if not request.text or not request.text.strip():
        raise HTTPException(status_code=400, detail="No text provided for field extraction")

    try:
        form_extractor.reset_extraction_state()
        print("🔗 Field extraction from provided text")
        form_result = form_extractor.extract_training_forms(request.text)

        if not form_result['success']:
            raise HTTPException(status_code=400, detail=f"Field extraction failed: {form_result.get('error', 'Unknown error')}")

        structured_data = []
        for record in form_result['training_records']:
            structured_data.append({
                'date': record.get('Date', ''),
                'training_type': record.get('Training Type', ''),
                'trainee_name': record.get('Trainee Name', ''),
                'iga': record.get('IGA', ''),
                'trb_members': record.get('TRB Members', ''),
                'total_flying_experience': record.get('Total Flying Experience', ''),
                'total_experience_on_type': record.get('Total Experience on Type', ''),
                'total_pic_experience': record.get('Total PIC Experience', ''),
                'review_decision_trb': record.get('REVIEW AND DECISION BY TRB', ''),
                'remarks_vp_pilots': record.get('Remarks by VP Pilots Training', ''),
            })

        return JSONResponse({
            "success": True,
            "total_sections": form_result['total_sections'],
            "processed_sections": form_result.get('processed_sections', form_result['total_sections']),
            "total_records": form_result['total_records'],
            "training_records": structured_data,
        })

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Field extraction failed: {str(e)}")


@app.post("/upload-pdf")
async def upload_pdf(file: UploadFile = File(...)):
    """
    Frontend-compatible endpoint for PDF upload and processing.
    This endpoint matches the frontend expectation and returns data in the format the UI expects.
    
    Complete pipeline: PDF → Raw Text → Structured JSON → Frontend Format
    """
    if not file.filename.lower().endswith('.pdf'):
        raise HTTPException(status_code=400, detail="File must be a PDF")
    
    temp_file = None
    try:
        # Step 1: Save uploaded file temporarily
        with tempfile.NamedTemporaryFile(delete=False, suffix='.pdf') as temp_file:
            content = await file.read()
            temp_file.write(content)
            temp_file_path = temp_file.name
        
        # Step 1.5: Reset extractor states explicitly
        print(f"🔄 Resetting extractor states for new file...")
        form_extractor.reset_extraction_state()
        
        # Step 2: Extract text from PDF
        print(f"🚀 Processing uploaded file: {file.filename}")
        print(f"📄 Temp file path: {temp_file_path}")
        print(f"📊 File size: {len(content)} bytes")
        print("=" * 60)
        
        pdf_result = pdf_extractor.extract_pdf_text(temp_file_path)
        
        # Clean up temp file immediately after extraction
        os.unlink(temp_file_path)
        
        if not pdf_result['success']:
            raise HTTPException(status_code=400, detail=f"PDF extraction failed: {pdf_result.get('error', 'Unknown error')}")
        
        # Step 3: Extract structured forms from text
        print(f"\n🔗 Processing extracted text for forms...")
        form_result = form_extractor.extract_training_forms(pdf_result['extracted_text'])
        
        if not form_result['success']:
            raise HTTPException(status_code=400, detail=f"Form extraction failed: {form_result.get('error', 'Unknown error')}")
        
        # Step 4: Convert backend field names to frontend field names
        structured_data = []
        for record in form_result['training_records']:
            # Map backend field names to frontend field names
            frontend_record = {
                'date': record.get('Date', ''),
                'training_type': record.get('Training Type', ''),
                'trainee_name': record.get('Trainee Name', ''),
                'iga': record.get('IGA', ''),
                'trb_members': record.get('TRB Members', ''),
                'total_flying_experience': record.get('Total Flying Experience', ''),
                'total_experience_on_type': record.get('Total Experience on Type', ''),
                'total_pic_experience': record.get('Total PIC Experience', ''),
                'review_decision_trb': record.get('REVIEW AND DECISION BY TRB', ''),
                'remarks_vp_pilots': record.get('Remarks by VP Pilots Training', '')
            }
            structured_data.append(frontend_record)
        
        # Step 5: Prepare frontend-compatible response
        response_data = {
            "success": True,
            "message": f"Successfully processed {file.filename}! Found {len(structured_data)} training records.",
            "file_name": file.filename,
            "structured_data": structured_data,
            "processing_info": {
                "pdf_pages": pdf_result['page_count'],
                "text_length": pdf_result['text_length'],
                "file_size_mb": pdf_result['file_size_mb'],
                "processing_method": pdf_result['processing_method'],
                "text_sections": form_result['total_sections'],
                "total_records": form_result['total_records']
            }
        }
        
        return JSONResponse(response_data)
        
    except HTTPException:
        raise
    except Exception as e:
        # Clean up temp file if it exists
        if temp_file and os.path.exists(temp_file_path):
            try:
                os.unlink(temp_file_path)
            except:
                pass
        
        raise HTTPException(status_code=500, detail=f"Processing failed: {str(e)}")


@app.post("/add_to_db")
async def add_to_database(request: DatabaseUploadRequest):
    """
    Add training records to MongoDB database.
    
    Groups records by IGA and stores them in the specified MongoDB structure.
    """
    try:
        # Validate input
        if not request.training_records:
            raise HTTPException(status_code=400, detail="No training records provided")
        
        print(f"📊 Received {len(request.training_records)} training records for database upload")
        
        # Get MongoDB connection
        client = get_mongodb_client()
        db_name = os.getenv('database_name', 'Pilot_Training_details')
        collection_name = os.getenv('collection_name', 'Opticlimb')
        
        db = client[db_name]
        collection = db[collection_name]
        
        # Transform data to MongoDB format
        epr_groups = format_training_data_for_mongo(request.training_records)
        
        if not epr_groups:
            raise HTTPException(status_code=400, detail="No valid EPR records found in training data")
        
        print(f"🔄 Processing {len(epr_groups)} EPR groups:")
        for epr_key in epr_groups.keys():
            print(f"   - {epr_key}: {len(epr_groups[epr_key]['training_dates'])} training dates")
        
        # Insert or update records in MongoDB
        records_added = 0
        epr_records = []
        
        for epr_key, epr_data in epr_groups.items():
            try:
                # Check if EPR record already exists
                existing_record = collection.find_one({"EPR": epr_data["EPR"]})
                
                if existing_record:
                    # Update existing record by appending new training dates
                    existing_dates = existing_record.get("training_dates", [])
                    updated_dates = existing_dates + epr_data["training_dates"]
                    
                    result = collection.update_one(
                        {"EPR": epr_data["EPR"]},
                        {
                            "$set": {
                                "training_dates": updated_dates,
                                "timestamp": datetime.utcnow().isoformat()
                            }
                        }
                    )
                    
                    if result.modified_count > 0:
                        records_added += len(epr_data["training_dates"])
                        epr_records.append(f"Updated {epr_key}")
                        print(f"✅ Updated existing EPR record: {epr_key}")
                else:
                    # Insert new record
                    insert_document = {
                        "EPR": epr_data["EPR"],
                        "training_dates": epr_data["training_dates"],
                        "timestamp": datetime.utcnow().isoformat()
                    }
                    
                    result = collection.insert_one(insert_document)
                    
                    if result.inserted_id:
                        records_added += len(epr_data["training_dates"])
                        epr_records.append(f"Created {epr_key}")
                        print(f"✅ Inserted new EPR record: {epr_key}")
                        
            except Exception as e:
                print(f"❌ Error processing {epr_key}: {str(e)}")
                continue
        
        # Close MongoDB connection
        client.close()
        
        if records_added == 0:
            return JSONResponse({
                "success": False,
                "message": "No records were added to database",
                "records_added": 0,
                "epr_records": []
            })
        
        print(f"🎉 Successfully added {records_added} training records to database")
        
        return JSONResponse({
            "success": True,
            "message": f"Successfully added {records_added} training records to database",
            "records_added": records_added,
            "epr_records": epr_records
        })
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"❌ Database upload error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Database upload failed: {str(e)}")


@app.get("/get_training_records")
async def get_training_records():
    """
    Fetch all training records from MongoDB using aggregation pipeline.
    
    Returns flattened training records suitable for table display.
    """
    try:
        # Get MongoDB connection
        client = get_mongodb_client()
        db_name = os.getenv('database_name', 'Opticlimb')
        collection_name = os.getenv('collection_name', 'Pilot_Training_details')
        
        db = client[db_name]
        collection = db[collection_name]
        
        print(f"📊 Fetching training records from {db_name}.{collection_name}")
        
        # Aggregation pipeline to flatten the training records and sort by timestamp (latest first)
        pipeline = [
            {
                "$unwind": "$training_dates"
            },
            {
                "$project": {
                    "_id": 0,
                    "Date": "$training_dates.date",
                    "Training Type": "$training_dates.details.training_type",
                    "Trainee Name": "$training_dates.details.trainee_name", 
                    "IGA": "$EPR",
                    "TRB Members": "$training_dates.details.trb_members",
                    "Total Flying Experience": "$training_dates.details.total_flying_experience",
                    "Experience on Type": "$training_dates.details.total_experience_on_type", 
                    "Total PIC Experience": "$training_dates.details.total_pic_experience",
                    "TRB Review & Decision": "$training_dates.details.review_decision_trb",
                    "VP Training Remarks": "$training_dates.details.remarks_vp_pilots",
                    "record_id": {"$toString": "$_id"},  # Convert ObjectId to string for frontend
                    "timestamp": "$timestamp"  # Include timestamp for sorting
                }
            },
            {
                "$sort": {
                    "timestamp": -1  # Sort by timestamp descending (latest first)
                }
            }
        ]
        
        # Execute aggregation
        records = list(collection.aggregate(pipeline))
        
        # Close MongoDB connection
        client.close()
        
        print(f"✅ Successfully fetched {len(records)} training records")
        
        return JSONResponse({
            "success": True,
            "message": f"Successfully fetched {len(records)} training records",
            "records": records,
            "total_count": len(records)
        })
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"❌ Error fetching training records: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to fetch training records: {str(e)}")


# ── Serve React SPA static files (production only) ──────────────────────────
import pathlib
from fastapi.responses import FileResponse

_static_dir = pathlib.Path(__file__).resolve().parent.parent / "static"

if _static_dir.is_dir():
    @app.get("/{full_path:path}")
    async def serve_react_app(full_path: str):
        """Serve React SPA — static assets + client-side routing fallback"""
        file_path = (_static_dir / full_path).resolve()
        if not str(file_path).startswith(str(_static_dir)):
            return FileResponse(_static_dir / "index.html")
        if file_path.is_file():
            return FileResponse(file_path)
        return FileResponse(_static_dir / "index.html")

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
#updated port