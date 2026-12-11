"""Read ruled table geometry from source pixels; never infer or fill cell text.

Hints are conservative: a grid needs at least three horizontal rules and an
interior vertical rule. Frames around independent passages are not tables.
"""


def _runs(values, minimum, threshold=210, density=.85):
    start = None
    last = None
    dark = 0
    for index, value in enumerate(values):
        if value < threshold:
            if start is None:
                start = index
                dark = 0
            last = index
            dark += 1
        elif start is not None and index-last > 4:
            if last-start+1 >= minimum and dark/(last-start+1) >= density:
                yield start, last
            start = None
    if start is not None and last-start+1 >= minimum and dark/(last-start+1) >= density:
        yield start, last


def _merge(lines, tolerance=7):
    groups = []
    for pos, start, end in sorted(lines):
        match = next((g for g in reversed(groups) if pos - g['last'] <= tolerance and min(end, g['end']) >= max(start, g['start'])), None)
        if match:
            match.update(last=pos, start=min(start, match['start']), end=max(end, match['end']))
        else:
            groups.append({'first':pos,'last':pos,'start':start,'end':end})
    return [((g['first']+g['last'])/2, g['start'], g['end']) for g in groups]


def grid_hints(pix):
    import pymupdf
    gray = pymupdf.Pixmap(pymupdf.csGRAY, pix)
    width, height, stride, pixels = gray.width, gray.height, gray.stride, gray.samples
    horizontal = []
    for y in range(height):
        for start, end in _runs(pixels[y*stride:y*stride+width], max(70, int(width*.10))):
            horizontal.append((y,start,end))
    horizontal = _merge(horizontal)
    # Group outer rules by their horizontal extents, tolerating raster skew.
    clusters = []
    for line in horizontal:
        match = next((g for g in clusters if abs(g[0][1]-line[1]) <= 10 and abs(g[0][2]-line[2]) <= 10), None)
        if match is None:
            clusters.append([line])
        else:
            match.append(line)
    candidates = [g for g in clusters if len(g) >= 3]
    if not candidates:
        return []
    vertical = []
    for x in range(width):
        column = pixels[x:height*stride:stride]
        for start, end in _runs(column, max(60, int(height*.05))):
            vertical.append((x,start,end))
    vertical = _merge(vertical)
    separated=[]
    for group in candidates:
        chunk=[]
        for line in sorted(group):
            if chunk:
                mid=(chunk[-1][0]+line[0])/2
                left,right=group[0][1],group[0][2]
                continuous=any((abs(x-left)<=10 or abs(x-right)<=10) and y0-5 <= mid <= y1+5 for x,y0,y1 in vertical)
                if not continuous:
                    if len(chunk)>=3:separated.append(chunk)
                    chunk=[]
            chunk.append(line)
        if len(chunk)>=3:separated.append(chunk)
    candidates=separated
    results = []
    for group in candidates:
        left, right = min(g[1] for g in group), max(g[2] for g in group)
        top, bottom = min(g[0] for g in group), max(g[0] for g in group)
        vs = [(x,y0,y1) for x,y0,y1 in vertical if left-8 <= x <= right+8 and y1 >= top and y0 <= bottom]
        margin=max(10,(right-left)*.05)
        vs = [(x,y0,y1) for x,y0,y1 in vs if abs(x-left) <= 8 or abs(x-right) <= 8 or left+margin < x < right-margin]
        if not any(left+10 < x < right-10 for x,_,_ in vs):
            continue
        boundaries = [left,right,*[x for x,_,_ in vs]]
        hs = [(y,x0,x1) for y,x0,x1 in horizontal
              if top-7 <= y <= bottom+7 and x1 >= left and x0 <= right
              and any(abs(x0-x) <= 10 for x in boundaries)
              and any(abs(x1-x) <= 10 for x in boundaries)]
        xs = sorted({round(left),round(right),*(round(x) for x,_,_ in vs)})
        ys = sorted({round(top),round(bottom),*(round(y) for y,_,_ in hs)})
        def collapse(values):
            result = []
            for value in values:
                if result and value-result[-1] <= 9:
                    result[-1] = round((result[-1]+value)/2)
                else:
                    result.append(value)
            return result
        xs, ys = collapse(xs), collapse(ys)
        if len(xs) > 25 or len(ys) > 80:
            continue
        covered, cells = set(), []
        ambiguous = False
        for row in range(len(ys)-1):
            for col in range(len(xs)-1):
                if (row,col) in covered:
                    continue
                mid_y = (ys[row]+ys[row+1])/2
                cs = 1
                while col+cs < len(xs)-1:
                    boundary = xs[col+cs]
                    if any(abs(x-boundary) <= 9 and y0-8 <= mid_y <= y1+8 for x,y0,y1 in vs):
                        break
                    cs += 1
                mid_x = (xs[col]+xs[col+cs])/2
                rs = 1
                while row+rs < len(ys)-1:
                    boundary = ys[row+rs]
                    if any(abs(y-boundary) <= 9 and x0-8 <= mid_x <= x1+8 for y,x0,x1 in hs):
                        break
                    rs += 1
                positions = {(r,c) for r in range(row,row+rs) for c in range(col,col+cs)}
                if positions & covered:
                    ambiguous = True
                    break
                covered.update(positions)
                cells.append({'row':row+1,'column':col+1,'rowspan':rs,'colspan':cs,'bounds':[xs[col],ys[row],xs[col+cs],ys[row+rs]]})
            if ambiguous:
                break
        if ambiguous:
            continue  # A decorative outer frame must not discard another valid grid.
        grid={'rows':len(ys)-1,'columns':len(xs)-1,'cells':cells,'bounds':[xs[0],ys[0],xs[-1],ys[-1]]}
        if cells and cells[0]['row']==1 and cells[0]['colspan']==grid['columns']:
            grid['header_bounds']=[xs[0],ys[0],xs[-1],ys[cells[0]['rowspan']]]
        results.append(grid)
    return results[:5]


def underlined_words(pix, words):
    """Positive evidence only: short continuous rules just below OCR word boxes.

    Long table rules are excluded. No text is OCRed or invented by this function.
    """
    import pymupdf
    gray = pymupdf.Pixmap(pymupdf.csGRAY, pix)
    pixels, stride, width, height = gray.samples, gray.stride, gray.width, gray.height
    groups = []
    for x0,y0,x1,y1,text in words:
        left, right = max(0,int(x0)), min(width-1,int(x1)+1)
        size = right-left
        if size < 8 or not text.strip():
            continue
        for y in range(max(0,int(y1)-2),min(height,int(y1)+8)):
            row = pixels[y*stride:y*stride+width]
            if sum(v < 170 for v in row[left:right]) < size*.85:
                continue
            # Follow the source rule beyond the word to reject table borders.
            a,b=left,right
            while a > 0 and row[a-1] < 170:
                a-=1
            while b < width-1 and row[b] < 170:
                b+=1
            if b-a <= max(180,size*4):
                group=next((group for group in groups if abs(group['y']-y) <= 3 and min(group['b'],b) >= max(group['a'],a)),None)
                if group is None:
                    groups.append({'a':a,'b':b,'y':y,'words':[(left,text)]})
                else:
                    group['words'].append((left,text))
                break
    return [' '.join(text for _,text in sorted(set(group['words']))) for group in groups]
