"""Import a group-export style xlsx (Full Number column) as NOT opted in.
Usage: python import_xlsx.py file.xlsx [source-label]"""
import sys, openpyxl
from app import import_rows
ws = openpyxl.load_workbook(sys.argv[1], read_only=True).active
rows = [("", r[3] or f"{r[1]}{r[2]}") for r in list(ws.iter_rows(values_only=True))[1:] if r and (r[3] or r[2])]
print("added/dupes/bad:", import_rows(rows, sys.argv[2] if len(sys.argv) > 2 else "xlsx-import", consent=0))
