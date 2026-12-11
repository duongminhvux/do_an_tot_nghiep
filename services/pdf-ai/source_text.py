"""Optional source-grounding using the Tesseract integration already in PyMuPDF.

OCR is a noisy witness, never an answer key or replacement for the source image.
It supplies completeness checks and visible section headings to the Vision call.
"""
from collections import Counter
import logging
import os
import re
from statistics import median

LOG = logging.getLogger(__name__)


def tokens(text):
    return re.findall(r'[a-z0-9]+', text.lower())


def split_rating_frames(grids,text):
    """Separate a rating matrix from full-width identity/comment panels.

    The enclosing form frame is not an extra set of columns for those panels.
    Coordinates and spans come from pixels, never benchmark labels.
    """
    rating_signals=sum(bool(re.search(term,text,re.I)) for term in ('satisfaction','overall','quality','helpfulness','very happy','very unhappy','excellent'))
    if rating_signals<2:return grids
    result=[]
    for grid in grids:
        row_cells={r:[c for c in grid['cells'] if c['row']==r] for r in range(1,grid['rows']+1)}
        core=[r for r,cells in row_cells.items() if len(cells)==grid['columns'] and all(c['rowspan']==c['colspan']==1 for c in cells)]
        outside=[c for c in grid['cells'] if c['row'] not in core]
        if len(core)<3 or core!=list(range(core[0],core[-1]+1)) or not outside or not all(c['colspan']==grid['columns'] and c['rowspan']==1 for c in outside):
            result.append(grid);continue
        cells=[dict(c,row=c['row']-core[0]+1) for c in grid['cells'] if c['row'] in core]
        bounds=[min(c['bounds'][0] for c in cells),min(c['bounds'][1] for c in cells),max(c['bounds'][2] for c in cells),max(c['bounds'][3] for c in cells)]
        result.append({'rows':len(core),'columns':grid['columns'],'cells':cells,'bounds':bounds})
    return result


def read_source(pix):
    if os.getenv('PDF_AI_OCR_HINTS', 'true').lower() != 'true' or not os.getenv('TESSDATA_PREFIX'):
        return {'text': '', 'titles': [], 'word_count': 0}
    try:
        import pymupdf
        image = pix if pix.n == 3 else pymupdf.Pixmap(pymupdf.csRGB, pix)
        if image.alpha:
            image=pymupdf.Pixmap(image,0)
        scale=max(1.0,min(2.5,1200/image.width))
        ocr_image=pymupdf.Pixmap(image,image.width*scale,image.height*scale) if scale > 1 else image
        if ocr_image.alpha:
            ocr_image=pymupdf.Pixmap(ocr_image,0)
        with pymupdf.open(stream=ocr_image.pdfocr_tobytes(language='eng'), filetype='pdf') as doc:
            lines = [line.strip() for line in doc[0].get_text().splitlines()]
            sx,sy=pix.width/doc[0].rect.width,pix.height/doc[0].rect.height
            words=[(w[0]*sx,w[1]*sy,w[2]*sx,w[3]*sy,w[4]) for w in doc[0].get_text('words')]
        cleaned = [line for line in lines if line and not re.match(r'^Questions?\s+\d', line, re.I) and not re.fullmatch(r'\d{1,3}', line)]
        titles = [line for line in cleaned if re.match(r'^(?:E-?mail(?: Message)?|MEMO|NOTICE|RECEIPT|INVOICE)(?:\s*[-:#].*|\s*)$', line, re.I)
                  and not re.fullmatch(r'(?:INVOICE|RECEIPT)\s*[:#]\s*[A-Za-z0-9-]+',line,re.I)
                  and not re.match(r'^E-?mail\s*:',line,re.I)]
        text = '\n'.join(cleaned)
        gap_candidates=sorted({int(n) for n in re.findall(r'\b(13[1-9]|14[0-6])\.',text)})
        gap_numbers=gap_candidates if re.search(r'[-_]{3}',text) else []
        ambiguous_units=[]
        for word in words:
            match=re.search(r'(?<![A-Za-z0-9])([IOl][KMGT]B)(?![A-Za-z])',word[4])
            if match:
                height=word[3]-word[1]
                ambiguous_units.append({'token':match[1],'bounds':[0,max(0,word[1]-height*.3),pix.width,min(pix.height,word[3]+height*.3)]})
        source_fields=[]
        for label,value in zip(cleaned,cleaned[1:]):
            if re.fullmatch(r'[A-Za-z][^:\n]{1,59}:\s*\*?',label) and not re.fullmatch(r'.+:\s*\*?',value):
                source_fields.append([label,value])
        leading_heading=''
        if words:
            typical=median(w[3]-w[1] for w in words)
            first_line=[w for w in words if abs(w[1]-words[0][1]) <= typical*.3]
            if len(first_line)>=2 and median(w[3]-w[1] for w in first_line)>typical*1.35:
                leading_heading=' '.join(w[4] for w in first_line)
            elif 2<=len(first_line)<=12 and all(re.fullmatch(r"[A-Z][A-Z'-]*",w[4]) for w in first_line):
                center=(min(w[0] for w in first_line)+max(w[2] for w in first_line))/2
                bottom=max(w[3] for w in first_line)
                next_top=min((w[1] for w in words if w[1]>bottom),default=bottom)
                if abs(center-pix.width/2)<pix.width*.15 and next_top-bottom>typical*.6 and median(w[3]-w[1] for w in first_line)>=typical*1.05:
                    leading_heading=' '.join(w[4] for w in first_line)
        from image_grid import grid_hints, underlined_words
        reliable=bool(words) and median(w[3]-w[1] for w in words) >= 14
        grids=split_rating_frames(grid_hints(image),text)
        if not reliable or (words and any(cell['bounds'][0] <= (words[0][0]+words[0][2])/2 <= cell['bounds'][2] and cell['bounds'][1] <= (words[0][1]+words[0][3])/2 <= cell['bounds'][3] for grid in grids for cell in grid['cells'])):
            leading_heading=''
        for grid in grids:
            grid['row_bounds']=[[grid['bounds'][0],min(c['bounds'][1] for c in grid['cells'] if c['row']==r),grid['bounds'][2],max(c['bounds'][3] for c in grid['cells'] if c['row']==r)] for r in range(1,grid['rows']+1)] if all(any(c['row']==r for c in grid['cells']) for r in range(1,grid['rows']+1)) else []
            if reliable and grid.get('bounds'):
                gx0,gy0,gx1,gy1=grid['bounds']
                grid['outside_text']=' '.join(w[4] for w in words if not (gx0<(w[0]+w[2])/2<gx1 and gy0<(w[1]+w[3])/2<gy1))
            source_rows=[['' for _ in range(grid['columns'])] for _ in range(grid['rows'])]
            for cell in grid['cells']:
                x0,y0,x1,y1=cell.pop('bounds')
                if reliable and cell['row']==grid['rows'] and cell['colspan']==grid['columns']:
                    footer=' '.join(w[4] for w in words if x0 < (w[0]+w[2])/2 < x1 and y0 < (w[1]+w[3])/2 < y1)
                    if len(tokens(footer))>=3:
                        grid['footer_text']=footer
                if reliable and len(grid['cells']) >= 30:
                    source_rows[cell['row']-1][cell['column']-1]=' '.join(w[4] for w in words if x0 < (w[0]+w[2])/2 < x1 and y0 < (w[1]+w[3])/2 < y1)
            if reliable and len(grid['cells']) >= 30:
                grid['source_rows']=source_rows
            bounds=grid.pop('header_bounds',None)
            if bounds and reliable:
                x0,y0,x1,y1=bounds
                header=' '.join(w[4] for w in words if x0 < (w[0]+w[2])/2 < x1 and y0 < (w[1]+w[3])/2 < y1)
                if len(tokens(header)) >= 4:
                    grid['header_text']=header
        choice_regions=[]
        if reliable and words:
            typical=median(w[3]-w[1] for w in words)
            candidates=[w for w in words if (re.search(r'[|\u2610\u2611\u2612]$',w[4]) or re.fullmatch(r'\[\]',w[4])) and not re.search(r'\d{1,2}:\d{2}',w[4]) and typical*.7 <= w[3]-w[1] <= typical*2.2 and not any(g['bounds'][0] <= (w[0]+w[2])/2 <= g['bounds'][2] and g['bounds'][1] <= (w[1]+w[3])/2 <= g['bounds'][3] for g in grids)]
            if len(candidates)>=2:
                groups=[]
                for word in candidates:
                    group=next((group for group in groups if abs((group[0][1]+group[0][3]-word[1]-word[3])/2)<typical),None)
                    if group is None:groups.append([word])
                    else:group.append(word)
                for group in sorted(groups,key=lambda group:group[0][1])[:2]:
                    choice_regions.append([0,max(0,min(w[1] for w in group)-typical*.4),pix.width,min(pix.height,max(w[3] for w in group)+typical*.4)])
        offer_cards=not grids and len(re.findall(r'\bper person\b',text,re.I))>=2 and bool(re.search(r'\bpackage\b',text,re.I))
        return {'text': text[:16000], 'titles': titles, 'word_count': len(tokens(text)), 'grids': grids, 'underlined_words':underlined_words(image,words), 'hint_reliable':reliable, 'source_fields':source_fields if len(source_fields)>=4 else [], 'leading_heading':leading_heading, 'ambiguous_units':ambiguous_units,'choice_regions':choice_regions,'offer_cards':offer_cards,'gap_numbers':gap_numbers,'gap_candidates':gap_candidates}
    except Exception as exc:
        LOG.info('Optional source OCR unavailable: %s', exc)
        return {'text': '', 'titles': [], 'word_count': 0}


def visible_text(value):
    if isinstance(value, dict):
        if isinstance(value.get('text'), str):
            yield value['text']
        if value.get('type') in ('blank', 'insertionMarker'):
            yield str(value['number'])
        for child in value.values():
            yield from visible_text(child)
    elif isinstance(value, list):
        for child in value:
            yield from visible_text(child)


def check_coverage(value, source):
    def times(text):return {re.sub(r'[^a-z0-9:]','',match.lower()) for match in re.findall(r'\d{1,2}:\d{2}\s*[AP]\.?M\.?',text,re.I)}
    if all(item['document']['documentType']=='MESSAGE' for item in value['documents']):
        expected_times=times(source['text'])
        if len(expected_times)>=2 and not expected_times.issubset(times(' '.join(visible_text(value)))):
            raise ValueError('Chat timestamps were omitted; preserve each visible time with its message')
    def blank_numbers(node):
        if isinstance(node,dict):
            if node.get('type')=='blank':yield node['number']
            for child in node.values():yield from blank_numbers(child)
        elif isinstance(node,list):
            for child in node:yield from blank_numbers(child)
    if not set(source.get('gap_numbers',[])).issubset(set(blank_numbers(value))):
        raise ValueError('Printed numbered gaps were omitted; read the small numbers below the dashed gaps and preserve their sentence positions')
    # OCR commonly reads bullet glyphs as orphan letters (e, o, l). These
    # aren't evidence of missing prose; keep meaningful single-word a/I and
    # all numbers, and audit actual list structure separately.
    def coverage_tokens(text):
        return [word for word in tokens(text) if len(word) > 1 or word in ('a', 'i') or word.isdigit()]
    expected = Counter(coverage_tokens(source['text']))
    if sum(expected.values()) < 4:
        return
    actual = Counter(coverage_tokens(' '.join(visible_text(value))))
    tables=[]
    def collect_tables(node):
        if isinstance(node,dict):
            if node.get('type')=='table':tables.append(node)
            for child in node.values():collect_tables(child)
        elif isinstance(node,list):
            for child in node:collect_tables(child)
    collect_tables(value)
    fields=source.get('source_fields',[])
    timestamped_chat=all(item['document']['documentType']=='MESSAGE' for item in value['documents']) and len(re.findall(r'\d{1,2}:\d{2}\s*[AP]\.?M',source['text'],re.I))>=2
    if len(fields)>=4 and not timestamped_chat:
        candidates=[' '.join(visible_text(row)) for table in tables for row in table['rows']]
        candidates += [' '.join(visible_text(block)) for item in value['documents'] for block in item['document']['blocks'] if block.get('type')=='paragraph']
        fold=lambda text: ''.join(re.findall(r'[a-z0-9]+',text.lower()))
        matched=sum(any(fold(label) in fold(candidate) and fold(field_value) in fold(candidate) for candidate in candidates) for label,field_value in fields)
        if matched < len(fields)*.6:
            raise ValueError('Form values are shifted into other field rows. Keep each source label and ITS value in the SAME row or paragraph, beginning with '+repr(fields[0])+'. Do not put the form title in the first field cell or pair a value with the next label.')
    grids=source.get('grids',[])
    dense=[grid for grid in grids if grid.get('source_rows')]
    if dense and len(tables)<len(dense):
        raise ValueError('A measured source table was omitted; preserve every source grid as a table, including empty cells and X marks')
    if len(tables)==len(grids):
        for table,grid in zip(tables,grids):
            if grid.get('source_rows'):
                if len(table['rows'])!=grid['rows']:
                    raise ValueError(f"The source grid has {grid['rows']} rows and {grid['columns']} columns; transcribe ALL of them, including the header, empty cells and each printed X. Do not return an empty frame.")
                if all(len(row)==grid['columns'] for row in table['rows']):
                    for row,expected_row in zip(table['rows'],grid['source_rows']):
                        for cell,expected_cell in zip(row,expected_row):
                            if expected_cell.strip().lower()=='x' and 'x' not in tokens(' '.join(visible_text(cell))):
                                raise ValueError('An X was omitted or moved to another column in the source table; verify every marked source cell against the IMAGE')
            header=grid.get('header_text')
            if not header:continue
            expected_header=Counter(tokens(header))
            actual_header=Counter(tokens(' '.join(visible_text(table['rows'][0]))))
            if sum((expected_header & actual_header).values()) / sum(expected_header.values()) < .6:
                raise ValueError('The IMAGE has a merged first table row containing '+header+'. Keep that title/customer text INSIDE the first full-width cell, followed by a separate row of column headings. Do not move the title outside the table or merge all column headings together.')
    coverage = sum((expected & actual).values()) / sum(expected.values())
    reliable=source.get('hint_reliable',True)
    if coverage < .82 and (reliable or sum(actual.values()) < sum(expected.values())*.6):
        raise ValueError(f'Source text coverage is only {coverage:.0%}; transcribe ALL source paragraphs, headings and cells, not just the frame/title')
    if len(source['titles']) >= 2 and len(value['documents']) < len(source['titles']):
        raise ValueError('Independent source documents were merged; separate each visible framed section: ' + ' | '.join(source['titles']))
    actual_text = ' '.join(tokens(' '.join(visible_text(value))))
    for title in source['titles']:
        heading = re.match(r'^(?:NOTICE|MEMO|RECEIPT|INVOICE)\s*[-:#]\s*(.+)', title, re.I)
        if heading:
            meaningful_title = heading[1]
        elif re.fullmatch(r'MEMO|MEMORANDUM', title, re.I):
            meaningful_title = title
        else:
            continue
        if ' '.join(tokens(meaningful_title)) not in actual_text:
            raise ValueError('A visible document heading was omitted: ' + meaningful_title)
