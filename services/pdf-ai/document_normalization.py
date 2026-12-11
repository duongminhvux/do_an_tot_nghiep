"""Canonicalize visible markers and unambiguous document labels, without AI.

No text is invented or reordered. Classification affects metadata only. Numbered
paragraphs become lists only when they form a consecutive sequence.
"""
import copy
import re

MARKER = re.compile(r'_{2,}\s*\[(\d{1,3})\]\s*_{2,}|\[([1-4])\]')


def _runs(runs):
    result = []
    for run in runs:
        if 'text' not in run:
            result.append(run)
            continue
        start = 0
        for match in MARKER.finditer(run['text']):
            if match.start() > start:
                result.append({**run, 'text': run['text'][start:match.start()]})
            result.append({'type': 'blank' if match[1] else 'insertionMarker', 'number': int(match[1] or match[2])})
            start = match.end()
        if start < len(run['text']):
            result.append({**run, 'text': run['text'][start:]})
    return result


def _blocks(blocks, allow_lists=True):
    blocks = [block for block in blocks if not (block.get('type') == 'paragraph' and
        len(''.join(run.get('text', '') for run in block.get('runs', []))) < 150 and
        re.fullmatch(r'\s*Questions?\s+\d+(?:\s*[-–—]\s*\d+)?\s+refer\b[^\n]*', ''.join(run.get('text', '') for run in block.get('runs', [])), re.I))]
    for block in blocks:
        if 'runs' in block:
            block['runs'] = _runs(block['runs'])
        if block.get('type') == 'table':
            for row in block.get('rows', []):
                for cell in row:
                    if 'runs' in cell:
                        cell['runs'] = _runs(cell['runs'])
                    if 'paragraphs' in cell:
                        cell['paragraphs'] = _blocks(cell['paragraphs'], allow_lists=False)
        if block.get('type') in ('orderedList', 'bulletList'):
            block['items'] = [_blocks(item) for item in block['items']]
    output, index = [], 0
    def number(block):
        if block.get('type') != 'paragraph' or not block.get('runs'):
            return None
        return re.match(r'^\s*(\d{1,3})[.)]\s+', block['runs'][0].get('text', ''))
    while index < len(blocks):
        def bullet(block):
            if block.get('type')=='paragraph' and block.get('runs'):
                return re.match(r'^\s*[\u2022*]\s+',block['runs'][0].get('text',''))
        if allow_lists and bullet(blocks[index]):
            end=index+1
            while end<len(blocks) and bullet(blocks[end]):end+=1
            if end-index>=2:
                items=[]
                for block in blocks[index:end]:
                    runs=block['runs'];match=bullet(block)
                    runs[0]['text']=runs[0]['text'][match.end():]
                    items.append([block])
                output.append({'type':'bulletList','items':items});index=end
                continue
        first = number(blocks[index])
        end = index + 1
        if first:
            while end < len(blocks):
                current = number(blocks[end])
                if not current or int(current[1]) != int(first[1]) + end - index:
                    break
                end += 1
        if allow_lists and first and end - index >= 2:
            items = []
            for block in blocks[index:end]:
                match = number(block)
                runs = block['runs']
                remainder = runs[0]['text'][match.end():]
                block['runs'] = ([{**runs[0], 'text': remainder}] if remainder else []) + runs[1:]
                items.append([block])
            output.append({'type': 'orderedList', 'start': int(first[1]), 'items': items})
            index = end
        else:
            output.append(blocks[index])
            index += 1
    return output


def _texts(value):
    if isinstance(value, dict):
        if 'text' in value:
            yield value['text']
        for child in value.values():
            yield from _texts(child)
    elif isinstance(value, list):
        for child in value:
            yield from _texts(child)


def classify(document):
    blocks = document.get('blocks', [])
    first = next(_texts(blocks), '')
    leading = ' '.join(_texts(blocks[:3]))[:650]
    if re.fullmatch(r'\s*(?:MEMO|MEMORANDUM)\s*', first, re.I):
        return 'MEMO'
    if re.fullmatch(r'\s*i\s*n\s*v\s*o\s*i\s*c\s*e\s*',first,re.I):
        return 'INVOICE'
    if re.search(r'\b(?:From|Subject)\s*:', leading, re.I) or re.fullmatch(r'\s*E-?mail(?: Message)?\s*', first, re.I):
        return 'EMAIL'
    if re.search(r'\bnotice\b', first, re.I):
        return 'NOTICE'
    text = ' '.join(_texts(blocks))
    # Explicit document conventions, rather than incidental body keywords.
    if re.search(r'\b(?:survey|questionnaire)\s*$',first,re.I) and re.search(r'\b(?:Name\s*:|how you feel\b|please rate\b)',text,re.I):
        return 'FORM'
    if re.fullmatch(r'\s*WHILE YOU WERE OUT\s*',first,re.I) and re.search(r'\bName\s*:',text,re.I) and re.search(r'\bPhone\s*:',text,re.I):
        return 'FORM'
    if re.fullmatch(r'\s*COURSE DESCRIPTION\s*',first,re.I) or re.search(r'\bweather forecast\s*$',first,re.I):
        return 'OTHER'
    headings={''.join(_texts([block])).strip().lower() for block in blocks if block.get('type') in ('heading','paragraph')}
    if {'ingredients','directions'}.issubset(headings) and not re.search(r'[$\u20ac\u00a3]\s*\d',text):
        return 'OTHER'
    if re.search(r'\b(?:needed|wanted|vacancy|vacancies)\b',first,re.I) and re.search(r'\b(?:resume|cover letter|apply|applications)\b',text,re.I):
        return 'ADVERTISEMENT'
    if re.match(r'\s*Welcome\b',first,re.I) and re.search(r'\b(?:not permitted|not allowed|allowed only)\b',text,re.I):
        return 'NOTICE'
    if document['documentType']=='MESSAGE' and len(re.findall(r'\d{1,2}:\d{2}\s*[AP]\.?M\.?',text,re.I))>=2:
        return 'MESSAGE'
    if re.search(r'\bpackage deals\b',text,re.I) and re.search(r'\bflights\b',text,re.I) and re.search(r'\b\d+\s+nights\b',text,re.I):
        return 'ADVERTISEMENT'
    if document['documentType']=='OTHER' and re.search(r'\b(?:package deals|looking to sell)\b',text,re.I) and re.search(r'\b(?:per person|contact|for more information)\b',text,re.I):
        return 'ADVERTISEMENT'
    if re.search(r'\border summary\b', leading, re.I) and re.search(r'\b(?:customer|quantity)\b', text, re.I):
        return 'FORM'
    if re.search(r'\b(?:services we offer|free samples|special offer|for sale)\b', text, re.I) and re.search(r'\b(?:visit|send us|web site|website|call|price estimate)\b', text, re.I):
        return 'ADVERTISEMENT'
    # Explicit titles beat guesses based on table appearance or words in the body.
    for pattern, kind in [(r'\b(?:passenger ticket|boarding pass|rail ticket)\b', 'TICKET'),
                          (r'\breceipt\b', 'RECEIPT'), (r'\bmenu\b', 'MENU'),
                          (r'\binvoice\b', 'INVOICE'), (r'\bMEMO\b', 'MEMO')]:
        if re.search(pattern, leading, re.I) and not re.search(r'\b(?:From|Subject)\s*:', leading, re.I):
            return kind
    if re.search(r'\bBill\s+to\s*:',leading,re.I) and re.search(r'\b(?:subtotal|total due|tax)\b',text,re.I) and re.search(r'[$\u20ac\u00a3]\s*\d',text):
        return 'RECEIPT' if re.search(r'\b(?:billed to credit card|payment received|paid)\b',text,re.I) else 'INVOICE'
    times = re.findall(r'\(\d{1,2}:\d{2}\s*[AP]\.?M\.?\)', text, re.I)
    if len(times) >= 2 and not re.search(r'\bFrom\s*:', leading, re.I):
        return 'MESSAGE'
    if re.search(r'\b(?:From|Subject)\s*:', leading, re.I) or re.search(r'\bE-?mail Message\b', leading, re.I):
        return 'EMAIL'
    if re.match(r'\s*Dear\b', leading, re.I):
        return 'LETTER'
    if re.search(r'\b(?:business news|regional news|news|article)\b', first, re.I) and len(first.split())<=8:
        return 'ARTICLE'
    if re.search(r'\b(?:webinar|seminar|workshop)\b', text, re.I) and re.search(r'\b(?:sign up|register|registration|event web page)\b', text, re.I):
        return 'ADVERTISEMENT'
    if document['documentType']=='OTHER' and re.search(r'\bHours\s*:',text,re.I) and re.search(r'\b(?:visitors?|visits?|group bookings|admission)\b',text,re.I):
        return 'NOTICE'
    def insertion(value):
        if isinstance(value, dict):
            return value.get('type') == 'insertionMarker' or any(insertion(c) for c in value.values())
        return isinstance(value, list) and any(insertion(c) for c in value)
    if insertion(blocks) and document['documentType']=='OTHER':
        return 'ARTICLE'
    return document['documentType']


def _apply_grid_geometry(result, grids):
    # Some booking documents use two separate two-column panels with a merged
    # footer under each. Move an existing paragraph only when its complete text
    # matches the source footer; never generate footer wording from OCR.
    if len(result.get('documents',[]))==1 and len(grids)>1:
        blocks=result['documents'][0]['document']['blocks']
        indices=[i for i,b in enumerate(blocks) if b.get('type')=='table']
        fold=lambda text: ''.join(re.findall(r'\w+',text.lower()))
        if len(indices)==1:
            table=blocks[indices[0]]
            if len(table['rows'])==len(grids) and all(g['rows']==2 and g['columns']==2 and g.get('footer_text') and len(row)==2 for g,row in zip(grids,table['rows'])):
                panels=[]
                for grid,row in zip(grids,table['rows']):
                    matches=[(cell,p) for cell in row for p in cell.get('paragraphs',[]) if fold(' '.join(_texts(p)))==fold(grid['footer_text'])]
                    if len(matches)!=1:break
                    cell,paragraph=matches[0]
                    body=copy.deepcopy(row)
                    body[row.index(cell)]['paragraphs'].remove(paragraph)
                    panels.append({**table,'rows':[body,[{'header':False,'paragraphs':[copy.deepcopy(paragraph)],'rowspan':1,'colspan':2}]]})
                if len(panels)==len(grids):
                    blocks[indices[0]:indices[0]+1]=panels
    # Some Vision outputs put each physical row in a separate adjacent table.
    # Rejoin only when there is exactly one source grid and all row/cell counts
    # agree with it. Never combine separated tables or guess missing rows.
    if len(grids) == 1 and len(result.get('documents', [])) == 1:
        blocks = result['documents'][0]['document']['blocks']
        indices = [i for i, block in enumerate(blocks) if block.get('type') == 'table']
        grid = grids[0]
        if len(indices) > 1 and indices == list(range(indices[0], indices[-1]+1)):
            rows = [row for i in indices for row in blocks[i]['rows']]
            counts = [sum(cell['row'] == row+1 for cell in grid['cells']) for row in range(grid['rows'])]
            if len(rows) == grid['rows'] and [len(row) for row in rows] == counts:
                blocks[indices[0]]['rows'] = rows
                del blocks[indices[0]+1:indices[-1]+1]
    tables = []
    def collect(value):
        if isinstance(value, dict):
            if value.get('type') == 'table':
                tables.append(value)
            for child in value.values():
                collect(child)
        elif isinstance(value, list):
            for child in value:
                collect(child)
    collect(result)
    if len(tables) == len(grids):
        for table, grid in zip(tables, grids):
            if grid.get('footer_text') and len(table['rows'])==grid['rows']-1:
                fold=lambda text: ''.join(re.findall(r'\w+',text.lower()))
                matches=[(cell,p) for row in table['rows'] for cell in row for p in cell.get('paragraphs',[]) if fold(' '.join(_texts(p)))==fold(grid['footer_text'])]
                if len(matches)==1:
                    cell,paragraph=matches[0]
                    cell['paragraphs'].remove(paragraph)
                    table['rows'].append([{'header':False,'paragraphs':[paragraph],'rowspan':1,'colspan':grid['columns']}])
            rows=table['rows']
            expected=[[cell for cell in grid['cells'] if cell['row']==r+1] for r in range(grid['rows'])]
            full=lambda cells: len(cells)==1 and cells[0]['colspan']==grid['columns']
            if len(rows)>grid['rows'] and full(expected[-1]) and all(len(row)==len(cells) or (full(cells) and len(row)>1) for row,cells in zip(rows[:grid['rows']-1],expected[:-1])):
                # A physically unruled footer may contain several printed lines.
                # Preserve every returned line inside that single source cell.
                paragraphs=[]
                footer_rows=[]
                for row in rows[grid['rows']-1:]:
                    money=lambda cell: bool(re.fullmatch(r'\s*[$\u00a3\u20ac]\s*\d[\d,.]*\s*',' '.join(_texts(cell))))
                    if len(row)>2 and len(row)%2==0 and all(money(cell) for cell in row[1::2]):
                        footer_rows.extend(row[i:i+2] for i in range(0,len(row),2))
                    else:
                        footer_rows.append(row)
                for row in footer_rows:
                    runs=[]
                    for cell in row:
                        if runs:
                            runs.append({'text':' '})
                        for index,paragraph in enumerate(cell.get('paragraphs') or [{'type':'paragraph','runs':cell.get('runs',[])}]):
                            if index:
                                runs.append({'type':'hardBreak'})
                            runs.extend(paragraph['runs'])
                    paragraphs.append({'type':'paragraph','runs':runs})
                table['rows']=rows[:grid['rows']-1]+[[{'header':False,'paragraphs':paragraphs}]]
    # Without a one-to-one correspondence, keep model output for validation;
    # do not guess which table a source grid belongs to.
    if len(tables) != len(grids) or any(len(table['rows']) != grid['rows'] for table, grid in zip(tables, grids)):
        return
    for table, grid in zip(tables, grids):
        expected_rows = [[cell for cell in grid['cells'] if cell['row'] == row+1] for row in range(grid['rows'])]
        if any(len(row) != len(expected) and not (len(expected) == 1 and expected[0]['colspan'] == grid['columns'] and len(row) > 1) for row, expected in zip(table['rows'], expected_rows)):
            continue
        table['variant']='bordered'
        for index, (row, expected) in enumerate(zip(table['rows'], expected_rows)):
            if len(row) > 1 and len(expected) == 1:
                # One visibly merged source cell may be returned as label/value
                # cells. Keep every run/paragraph in order inside that source cell.
                paragraphs = []
                for cell in row:
                    paragraphs.extend(cell.get('paragraphs') or [{'type':'paragraph', 'runs':cell.get('runs', [])}])
                row = [{'header': all(cell.get('header', False) for cell in row), 'paragraphs': paragraphs}]
                table['rows'][index] = row
            for cell, geometry in zip(row, expected):
                cell['rowspan'] = geometry['rowspan']
                cell['colspan'] = geometry['colspan']
        # A title and customer field may be emitted as adjacent styled runs.
        # Restore a separator only when source OCR explicitly shows that word
        # boundary; never split a source word from model styling alone.
        header=grid.get('header_text','')
        if header:
            for cell in table['rows'][0]:
                for paragraph in cell.get('paragraphs',[]):
                    runs=paragraph['runs']
                    for left,right in zip(runs,runs[1:]):
                        a=re.search(r'(\w+)$',left.get('text',''))
                        b=re.match(r'^(\w+)',right.get('text',''))
                        if a and b and re.search(r'\b'+re.escape(a[1])+r'\s+'+re.escape(b[1])+r'\b',header):
                            right['text']=' '+right['text']


def _apply_underlines(value, words):
    if isinstance(value, dict):
        if 'runs' in value:
            runs=[]
            for run in value['runs']:
                text=run.get('text','')
                spans=[]
                for word in words:
                    spans.extend((m.start(),m.end()) for m in re.finditer(r'(?<!\w)'+re.escape(word)+r'(?!\w)',text))
                merged=[]
                for start,end in sorted(set(spans)):
                    if merged and (start <= merged[-1][1] or text[merged[-1][1]:start].isspace()):
                        merged[-1]=(merged[-1][0],max(end,merged[-1][1]))
                    else:
                        merged.append((start,end))
                if not merged:
                    runs.append(run)
                    continue
                pos=0
                for start,end in merged:
                    if start > pos:
                        runs.append({**run,'text':text[pos:start]})
                    runs.append({**run,'text':text[start:end],'marks':list(dict.fromkeys([*run.get('marks',[]),'underline']))})
                    pos=end
                if pos < len(text):
                    runs.append({**run,'text':text[pos:]})
            value['runs']=runs
        for child in value.values():
            _apply_underlines(child,words)
    elif isinstance(value,list):
        for child in value:
            _apply_underlines(child,words)


def normalize_response(value, source_titles=(), source_grids=(), source_underlines=(), source_lines=(), source_heading='', source_fields=()):
    # Contact fields are not document section headings, including a bare label
    # whose address OCR placed on the next line.
    source_titles=[title for title in source_titles if not re.match(r'^E-?mail\s*:',title,re.I)]
    result = copy.deepcopy(value)
    for item in result.get('documents', []):
        document = item['document']
        # Printed TOEIC Part 6 labels can be emitted as isolated inline runs
        # instead of blank nodes. Require a consecutive sequence in the Part 6
        # question range; list numbering at the start of a paragraph is excluded.
        labels=[]
        for block in document['blocks']:
            if block.get('type')=='paragraph':
                for index,run in enumerate(block['runs']):
                    match=re.fullmatch(r'\s*(\d{3})\.\s*',run.get('text',''))
                    if index>0 and match and 131 <= int(match[1]) <= 146:
                        labels.append((run,int(match[1])))
        numbers=[number for _,number in labels]
        if len(numbers)>=2 and numbers==list(range(numbers[0],numbers[0]+len(numbers))):
            for run,number in labels:
                run.clear()
                run.update(type='blank',number=number)
        document['blocks'] = _blocks(document['blocks'])
        # Restore source-observed line boundaries when the model puts distinct
        # short header/signature lines into adjacent runs of one paragraph.
        fold=lambda text: ' '.join(text.split())
        lines=[fold(line) for line in source_lines]
        pairs={(a,b) for a,b in zip(lines,lines[1:]) if a and b and len(a)<100 and len(b)<100}
        for block in document['blocks']:
            if block.get('type')!='paragraph':continue
            runs=[]
            for run in block['runs']:
                if runs and (fold(runs[-1].get('text','')),fold(run.get('text',''))) in pairs:
                    runs.append({'type':'hardBreak'})
                runs.append(run)
            block['runs']=runs
        document['documentType'] = classify(document)
    if source_heading and len(result.get('documents',[]))==1:
        document=result['documents'][0]['document']
        fold=lambda text: ' '.join(re.findall(r'\w+',text.lower()))
        if fold(source_heading) not in fold(' '.join(_texts(document['blocks']))):
            document['blocks'].insert(0,{'type':'heading','level':2,'runs':[{'text':source_heading,'marks':['bold']}]})
    # Copy only headings actually read from the source, with an unambiguous
    # one-to-one section order. No generated title or benchmark reference is used.
    if source_titles and len(source_titles) == len(result.get('documents', [])):
        labels = {'EMAIL':'EMAIL', 'E-MAIL':'EMAIL', 'MEMO':'MEMO', 'NOTICE':'NOTICE', 'RECEIPT':'RECEIPT', 'INVOICE':'INVOICE'}
        for item, title in zip(result['documents'], source_titles):
            match = re.match(r'^(E-?MAIL|MEMO|NOTICE|RECEIPT|INVOICE)\b', title, re.I)
            if not match:
                continue
            document = item['document']
            kind = labels[match[1].upper()]
            visible = ' '.join(_texts(document['blocks']))
            tail = re.match(r'^(?:MEMO|NOTICE|RECEIPT|INVOICE)\s*[-:#]\s*(.+)', title, re.I)
            meaningful = tail[1] if tail else title
            fold = lambda s: ' '.join(re.findall(r'[a-z0-9]+', s.lower()))
            if fold(meaningful) not in fold(visible):
                document['blocks'].insert(0, {'type':'heading', 'level':2, 'runs':[{'text':title, 'marks':['bold']}]})
            document['documentType'] = kind
    if source_grids:
        _apply_grid_geometry(result, source_grids)
    if len(source_fields)>=4:
        fold=lambda text: ''.join(re.findall(r'[a-z0-9]+',text.lower()))
        for item in result['documents']:
            for table in item['document']['blocks']:
                if table.get('type')!='table':continue
                cells=[cell for row in table['rows'] for cell in row]
                selected=[]
                used=set()
                for pair in source_fields:
                    row=[]
                    for text in pair:
                        matches=[i for i,cell in enumerate(cells) if i not in used and fold(' '.join(_texts(cell)))==fold(text)]
                        if len(matches)!=1:break
                        index=matches[0];used.add(index);row.append(cells[index])
                    if len(row)!=2:break
                    selected.append(row)
                if len(selected)!=len(source_fields):continue
                extras=[i for i in range(len(cells)) if i not in used]
                if len(extras)>2 or any(min(used)<i<max(used) for i in extras):continue
                full=lambda i:[{**cells[i],'rowspan':1,'colspan':2}]
                for row in selected:
                    for cell in row:cell.update(rowspan=1,colspan=1)
                table['rows']=[full(i) for i in extras if i<min(used)]+selected+[full(i) for i in extras if i>max(used)]
    if source_underlines:
        text=' '.join(_texts(result))
        unambiguous=[word for word in source_underlines if len(re.findall(r'(?<!\w)'+re.escape(word)+r'(?!\w)',text)) == 1]
        _apply_underlines(result,unambiguous)
    return result
