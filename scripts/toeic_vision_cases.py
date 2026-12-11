"""Additional synthetic cases and manually audited checkpoints from local scans.

Expected values are used only by the evaluator; they are never sent to the model.
"""
from pathlib import Path
import shutil


def generate_extended_samples(folder):
    import pymupdf
    samples = []

    def new(title, height=560):
        doc = pymupdf.open()
        page = doc.new_page(width=600, height=height)
        if title:
            page.insert_text((35, 45), title, fontsize=18, fontname='hebo')
        return doc, page

    def text(page, x, y, value, font='helv', size=12, underline=False):
        page.insert_text((x, y), value, fontsize=size, fontname=font)
        if underline:
            page.draw_line((x, y+2), (x+pymupdf.get_text_length(value, fontsize=size, fontname=font), y+2), width=.8)

    def table(page, rows, top=95, widths=(245, 245)):
        for y, row in enumerate(rows):
            for x, value in enumerate(row):
                left = 35 + sum(widths[:x])
                page.draw_rect(pymupdf.Rect(left, top+y*36, left+widths[x], top+(y+1)*36), width=.6)
                text(page, left+8, top+y*36+23, value, font='hebo' if y == 0 else 'helv')

    def save(name, doc, page, expected, scale=2, rotate=0, jpeg=None):
        target = folder / (name + ('.jpg' if jpeg else '.png'))
        pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale).prerotate(rotate))
        if jpeg:
            target.write_bytes(pix.tobytes('jpeg', jpg_quality=jpeg))
        else:
            pix.save(str(target))
        doc.save(str(folder / f'{name}.pdf'))
        doc.close()
        sample = {'name': name, 'label': name.replace('_', ' '), 'path': target, 'origin': 'synthetic', **expected}
        samples.append(sample)
        return sample

    for name, title, kind, rows in [
        ('ticket', 'North Coast Rail - Passenger Ticket', 'TICKET', [['Passenger', 'Avery Chen'], ['Departure', 'June 14, 08:45'], ['Seat', '12B'], ['Fare', '$49.80']]),
        ('receipt', 'Cafe Linden - Receipt', 'RECEIPT', [['Item', 'Amount'], ['Coffee', '$3.25'], ['Sandwich', '$6.75'], ['Total', '$10.00']]),
        ('menu', 'Linden Lunch Menu', 'MENU', [['Dish', 'Price'], ['Tomato soup', '$6.50'], ['Roast chicken', '$14.25'], ['Apple tart', '$5.00']]),
    ]:
        doc, page = new(title)
        table(page, rows)
        save(name, doc, page, {'type': kind, 'texts': [title], 'table': rows})

    doc, page = new('MEMO')
    lines = ['To: All department managers', 'From: Human Resources', 'Subject: Annual training', '1. Register by June 10.', '2. Bring your employee badge.', '3. Arrive before 9:00 A.M.']
    for i, line in enumerate(lines):
        text(page, 35, 90+i*30, line)
    save('ordered_list', doc, page, {'type': 'MEMO', 'texts': ['MEMO', *lines[:3], 'Register by June 10.', 'Bring your employee badge.', 'Arrive before 9:00 A.M.'], 'list_type': 'orderedList'})

    doc, page = new('Volunteer Notice')
    for i, line in enumerate(['Bring gloves', 'Wear comfortable shoes', 'Meet at the east gate']):
        page.draw_circle((42, 92+i*35), 2, color=(0,0,0), fill=(0,0,0))
        text(page, 55, 96+i*35, line)
    save('bullet_list', doc, page, {'type': 'NOTICE', 'texts': ['Volunteer Notice', 'Bring gloves', 'Wear comfortable shoes', 'Meet at the east gate'], 'list_type': 'bulletList'})

    doc, page = new('Dear Ms. Chen,')
    text(page, 35, 95, 'Thank you for renewing your membership.')
    text(page, 35, 130, 'Please retain this letter for your records.', font='heit')
    text(page, 35, 165, 'Your new membership expires on July 31, 2027.')
    text(page, 35, 215, 'Sincerely, Membership Services')
    save('italic_letter', doc, page, {'type': 'LETTER', 'texts': ['Dear Ms. Chen,', 'Thank you for renewing your membership.', 'Please retain this letter for your records.', 'Your new membership expires on July 31, 2027.', 'Sincerely, Membership Services'], 'marked': {'italic': ['Please retain this letter for your records.']}})

    doc, page = new('Conference Schedule')
    # One cell spans two columns and another spans two rows, with no false divider.
    cells = [(35,90,525,126,'Day One'), (35,126,280,198,'Morning'), (280,126,525,162,'Registration'), (280,162,525,198,'Opening Session')]
    for x0,y0,x1,y1,value in cells:
        page.draw_rect(pymupdf.Rect(x0,y0,x1,y1), width=.7)
        text(page, x0+10, y0+24, value, font='hebo' if value == 'Day One' else 'helv')
    save('merged_cells', doc, page, {'type': 'SCHEDULE', 'texts': ['Conference Schedule', 'Day One', 'Morning', 'Registration', 'Opening Session'], 'spans': [{'text': 'Day One', 'colspan': 2}, {'text': 'Morning', 'rowspan': 2}]})

    doc, page = new('Service Desk Schedule')
    table(page, [['Desk', 'Hours'], ['North', '08:00-11:00'], ['South', '13:00-16:00']], widths=(200,290))
    # Redraw the last cell with two separate lines; it is one cell, not new rows.
    page.draw_rect(pymupdf.Rect(236,132,524,167), color=None, fill=(1,1,1))
    text(page, 245, 145, '08:00-11:00', size=10)
    text(page, 245, 160, 'Appointment required', size=10)
    save('multiline_cell', doc, page, {'type': 'SCHEDULE', 'texts': ['Service Desk Schedule', 'North', 'South', '08:00-11:00', 'Appointment required', '13:00-16:00'], 'same_cell': ['08:00-11:00', 'Appointment required']})

    doc, page = new('Regional Business News')
    for i, line in enumerate(['The Riverton office opened on Monday.', 'Its first customer was a local florist.', 'The team plans to hire six assistants.']):
        text(page, 35, 100+i*35, line, size=10)
    for i, line in enumerate(['Meanwhile, the Lakeside branch expanded.', 'It now offers evening appointments.', 'The new hours begin on July 8.']):
        text(page, 315, 100+i*35, line, size=10)
    ordered = ['The Riverton office opened on Monday.', 'Its first customer was a local florist.', 'The team plans to hire six assistants.', 'Meanwhile, the Lakeside branch expanded.', 'It now offers evening appointments.', 'The new hours begin on July 8.']
    save('two_columns', doc, page, {'type': 'ARTICLE', 'texts': ['Regional Business News', *ordered], 'reading_order': ordered})

    doc, page = new('Office Expansion')
    lines = ['[1] The company will relocate next month.', '[2] The new building has a larger training room.', '[3] Staff will receive moving instructions on Friday.', '[4] All departments will remain open during the move.']
    for i, line in enumerate(lines):
        text(page, 35, 95+i*38, line, size=11)
    # A relocation announcement is a NOTICE; insertion points do not imply ARTICLE.
    save('insertion_markers', doc, page, {'type': 'NOTICE', 'texts': ['Office Expansion', *[line[4:] for line in lines]], 'insertions': [1,2,3,4]})

    def boxed(page, top, heading, lines):
        page.draw_rect(pymupdf.Rect(25,top,575,top+70+len(lines)*24), width=.8)
        text(page, 40, top+27, heading, font='hebo', size=14)
        for i, line in enumerate(lines):
            text(page, 40, top+55+i*24, line, size=11)

    doc, page = new('', height=680)
    boxed(page, 25, 'NOTICE - Building Maintenance', ['The elevators will be closed on August 12.', 'Use the east staircase between 9:00 A.M. and noon.'])
    boxed(page, 280, 'EMAIL', ['From: Sam Patel', 'To: All tenants', 'Subject: Elevator closure', 'Please contact security if you need assistance.'])
    save('double_passage', doc, page, {'types': ['NOTICE', 'EMAIL'], 'texts': ['Building Maintenance', 'The elevators will be closed on August 12.', 'Use the east staircase between 9:00 A.M. and noon.', 'Sam Patel', 'All tenants', 'Elevator closure', 'Please contact security if you need assistance.']})

    doc, page = new('', height=780)
    boxed(page, 20, 'EMAIL', ['From: Elena Ruiz', 'To: Purchasing', 'Subject: Order K702', 'Please confirm delivery of five desk lamps.'])
    boxed(page, 265, 'RECEIPT - Order K702', ['Desk lamps: 5 units', 'Amount paid: $175.00'])
    boxed(page, 475, 'NOTICE - Delivery Desk', ['Order K702 will arrive on September 18.', 'Collect packages from reception before 5:00 P.M.'])
    save('triple_passage', doc, page, {'types': ['EMAIL', 'RECEIPT', 'NOTICE'], 'texts': ['Elena Ruiz', 'Purchasing', 'Order K702', 'Please confirm delivery of five desk lamps.', 'Desk lamps: 5 units', 'Amount paid: $175.00', 'Delivery Desk', 'Order K702 will arrive on September 18.', 'Collect packages from reception before 5:00 P.M.']})

    # Same visible content rendered with rotation, weak contrast and low resolution.
    for name, scale, rotate, weak in [('low_resolution', .8, 0, False), ('skewed_scan', 2, 3, False), ('low_contrast', 2, 0, True)]:
        doc, page = new('Delivery Notice')
        lines = ['Order Q508 will arrive on October 21.', 'Please keep the receipt for 30 days.', 'For assistance, call 555-0184.']
        for i, line in enumerate(lines):
            text(page, 35, 100+i*40, line)
        if weak:
            page.draw_rect(page.rect, color=None, fill=(1,1,1), fill_opacity=.7)
        save(name, doc, page, {'type': 'NOTICE', 'texts': ['Delivery Notice', *lines]}, scale=scale, rotate=rotate, jpeg=40 if name == 'low_resolution' else None)

    doc, page = new('Project Update - West Office')
    text(page, 35, 100, 'Renovation of the west office begins on November 3.')
    text(page, 35, 140, 'Employees will use the second-floor meeting room.')
    first = save('continuation_page1', doc, page, {'type': 'NOTICE', 'texts': []})
    samples.remove(first)
    doc, page = new('')
    text(page, 35, 90, 'The renovation will finish on November 17.')
    text(page, 35, 130, 'This completes the project update for the west office.')
    second = save('continuation_page2', doc, page, {'type': 'NOTICE', 'texts': []})
    samples.remove(second)
    samples.append({'name':'page_continuation', 'label':'One document over two pages', 'path':first['path'], 'paths':[first['path'],second['path']], 'origin':'synthetic', 'type':'NOTICE', 'texts':['Project Update - West Office','Renovation of the west office begins on November 3.','Employees will use the second-floor meeting room.','The renovation will finish on November 17.','This completes the project update for the west office.']})
    return samples


def local_scan_samples(folder, root):
    """Manual visual checkpoints; no old AI output is treated as ground truth."""
    source = root / 'storage/pdf-ai/4b6354ac-f4f7-48f9-aefb-8f5ce5d1bb93/rc'
    definitions = [
        {'name':'real_invitation', 'file':'page-9-exercise-147-148.jpg', 'allowed_types':['NOTICE','ADVERTISEMENT','OTHER'], 'texts':['Focus Your Social Media Presence', 'Savan Business Center', 'For over 50 years', 'February 5', '10:00 A.M. to 11:00 A.M.', 'https://www.savanbusinesscenter.com/socialmedia']},
        {'name':'real_chat', 'file':'page-18-exercise-172-175.jpg', 'type':'MESSAGE', 'texts':['Gary Wendel', 'Jing Yu', 'Robbie Zuniga', 'Palisade', 'Riverview', 'Nathan Burry', '7:58 A.M.', 'Will do.'], 'reading_order':['7:40 A.M.', '7:42 A.M.', '7:43 A.M.', '7:44 A.M.', '7:46 A.M.', '7:47 A.M.', '7:50 A.M.', '7:55 A.M.', '7:57 A.M.', '7:58 A.M.']},
        {'name':'real_double_email', 'file':'page-24-exercise-186-190.jpg', 'types':['EMAIL','EMAIL'], 'texts':['Akihito Nakashima', 'Fowler Office Supplies', 'Order B19849', 'August 19', 'Gilchrist Shipping', 'Dear Mr. Nakashima,', '10 percent', '5 percent', 'Cameron Higgins']},
        {'name':'real_receipt', 'file':'page-25-exercise-186-190.jpg', 'type':'RECEIPT', 'texts':['Fowler Office Supplies', 'B19849', 'August 18', 'Printer paper', 'Toner (black)', 'Gel pens (blue)', 'Staples', '$152.00', '60 days', 'www.fowlerofficesupplies.com']},
    ]
    result = []
    for case in definitions:
        original = source / case.pop('file')
        if not original.exists():
            raise FileNotFoundError(f'Local scan unavailable: {original}')
        target = folder / f"{case['name']}.jpg"
        shutil.copy2(original, target)
        result.append({**case, 'path':target, 'origin':'local TOEIC scan', 'source':str(original.relative_to(root)), 'evaluation_scope':'manually audited checkpoints; full transcript accuracy not measured'})
    return result
